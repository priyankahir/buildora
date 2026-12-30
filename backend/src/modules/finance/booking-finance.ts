import type { TenantTx } from '../../database/tenant.js';
import type { TenantContext } from '../../types/context.js';
import { todayIn } from '../bookings/booking-pricing.js';
import { loadOrgTimeZone } from '../crm/crm-time.js';
import { postEntry, systemAccounts, type LedgerLine } from './ledger.js';
import {
  D,
  invalidField,
  invalidState,
  lockRows,
  money,
  paise,
  ZERO,
  type Decimal,
} from './receivables-common.js';

/**
 * Hooks the bookings module calls INSIDE its transaction (it already holds the unit and
 * booking row locks; finance then locks invoices by id — the same lock order).
 */

/** Total of the booking's CLEARED payments (what the customer has actually paid). */
export async function paidAmountForBooking(
  tx: TenantTx,
  organizationId: string,
  bookingId: string,
): Promise<Decimal> {
  const agg = await tx.payment.aggregate({
    where: { organizationId, bookingId, status: 'CLEARED' },
    _sum: { amount: true },
  });
  return agg._sum.amount ?? ZERO;
}

/**
 * Transfer guard: a booking changes owner only with its money settled — no open
 * (issued, unpaid) demands and no cheques awaiting clearance.
 */
export async function assertNoOpenDemands(
  tx: TenantTx,
  ctx: TenantContext,
  bookingId: string,
): Promise<void> {
  const openInvoices = await tx.invoice.count({
    where: {
      organizationId: ctx.organizationId,
      bookingId,
      status: { in: ['DRAFT', 'ISSUED', 'PARTIALLY_PAID'] },
    },
  });
  if (openInvoices > 0) {
    throw invalidState(
      'This booking has open demands. Settle or cancel them before transferring it.',
    );
  }
  const pending = await tx.payment.count({
    where: { organizationId: ctx.organizationId, bookingId, status: 'RECORDED' },
  });
  if (pending > 0) {
    throw invalidState('This booking has cheques awaiting clearance. Clear or bounce them first.');
  }
}

/**
 * Settle a booking's money when it is cancelled. Refuses while cheques await clearance.
 *
 * 1. Draft demands are cancelled.
 * 2. Open demands (ISSUED / PARTIALLY_PAID) are cancelled for their UNPAID part:
 *      unpaid = total − paid; unpaidGst = round(gst × unpaid / total); unpaidNet = unpaid − unpaidGst
 *      Dr Customer advances Σ unpaidNet + Dr GST payable Σ unpaidGst / Cr Customer receivables Σ unpaid
 *    (the demands keep their paid_amount as history).
 * 3. What was paid is settled:
 *      amountPaid  = Σ cleared payments of the booking
 *      paidGst     = Σ over demands round(gst × paid / total); paidNet = Σ paid − paidGst
 *      unallocated = amountPaid − Σ paid on demands
 *      refund      = amountPaid − deduction   (deduction ≤ amountPaid)
 *      Dr Customer advances paidNet + Dr GST payable paidGst + Dr Unallocated receipts unallocated
 *        / Cr Refunds payable refund + Cr Cancellation charges deduction
 *    The refund is a payable here; paying it out is a later step.
 *
 * GST on cancellations is an accounting matter for the organization's CA (no compliance
 * claim): the GST share of the money paid is moved out of GST payable with the rest.
 */
export async function postBookingCancellation(
  tx: TenantTx,
  ctx: TenantContext,
  bookingId: string,
  options: { deductionAmount: Decimal | string },
): Promise<{ amountPaid: Decimal; refundAmount: Decimal }> {
  const pending = await tx.payment.count({
    where: { organizationId: ctx.organizationId, bookingId, status: 'RECORDED' },
  });
  if (pending > 0) {
    throw invalidState('This booking has cheques awaiting clearance. Clear or bounce them first.');
  }
  const booking = await tx.booking.findFirstOrThrow({
    where: { id: bookingId, organizationId: ctx.organizationId },
    select: { bookingNumber: true, projectId: true, customerId: true },
  });
  const deduction = D(options.deductionAmount);
  const amountPaid = await paidAmountForBooking(tx, ctx.organizationId, bookingId);
  if (deduction.isNegative() || deduction.greaterThan(amountPaid)) {
    throw invalidField('deductionAmount', `Cannot exceed the amount paid (${money(amountPaid)})`);
  }
  const refund = amountPaid.minus(deduction);

  const invoices = await tx.invoice.findMany({
    where: { organizationId: ctx.organizationId, bookingId, status: { not: 'CANCELLED' } },
    select: { id: true, status: true, total: true, gstAmount: true, paidAmount: true },
  });
  await lockRows(
    tx,
    'invoices',
    ctx.organizationId,
    invoices.map((i) => i.id),
  );
  const now = new Date();
  let unpaidNet = ZERO;
  let unpaidGst = ZERO;
  let paidOnDemands = ZERO;
  let paidGst = ZERO;
  for (const inv of invoices) {
    if (inv.status !== 'DRAFT') {
      paidOnDemands = paidOnDemands.plus(inv.paidAmount);
      paidGst = paidGst.plus(paise(inv.gstAmount.times(inv.paidAmount).dividedBy(inv.total)));
    }
    if (inv.status === 'PAID') continue;
    if (inv.status !== 'DRAFT') {
      const unpaid = inv.total.minus(inv.paidAmount);
      const gst = paise(inv.gstAmount.times(unpaid).dividedBy(inv.total));
      unpaidGst = unpaidGst.plus(gst);
      unpaidNet = unpaidNet.plus(unpaid.minus(gst));
    }
    await tx.invoice.update({
      where: { id: inv.id },
      data: {
        status: 'CANCELLED',
        cancelledAt: now,
        cancelReason: 'Booking cancelled',
        version: { increment: 1 },
      },
      select: { id: true },
    });
  }

  const accounts = await systemAccounts(tx, ctx.organizationId);
  const tags = { projectId: booking.projectId, customerId: booking.customerId, bookingId };
  const entryDate = todayIn(await loadOrgTimeZone(tx, ctx.organizationId));
  const unpaid = unpaidNet.plus(unpaidGst);
  if (unpaid.greaterThan(0)) {
    await postEntry(tx, ctx, {
      entryDate,
      narration: `Open demands cancelled · booking ${booking.bookingNumber} cancelled`,
      sourceType: 'BOOKING_CANCEL',
      sourceId: bookingId,
      lines: [
        { accountId: accounts.CUSTOMER_ADVANCE, debit: unpaidNet, ...tags },
        { accountId: accounts.GST_OUTPUT, debit: unpaidGst, ...tags },
        { accountId: accounts.CUSTOMER_RECEIVABLE, credit: unpaid, ...tags },
      ],
    });
  }
  if (amountPaid.greaterThan(0)) {
    const unallocated = amountPaid.minus(paidOnDemands);
    const lines: LedgerLine[] = [
      { accountId: accounts.CUSTOMER_ADVANCE, debit: paidOnDemands.minus(paidGst), ...tags },
      { accountId: accounts.GST_OUTPUT, debit: paidGst, ...tags },
      { accountId: accounts.CUSTOMER_DEPOSIT, debit: unallocated, ...tags },
      { accountId: accounts.REFUND_PAYABLE, credit: refund, ...tags },
      { accountId: accounts.CANCELLATION_INCOME, credit: deduction, ...tags },
    ];
    await postEntry(tx, ctx, {
      entryDate,
      narration: `Money settled · booking ${booking.bookingNumber} cancelled (refund ${money(refund)}, charges ${money(deduction)})`,
      sourceType: 'BOOKING_CANCEL',
      sourceId: bookingId,
      lines,
    });
  }
  return { amountPaid, refundAmount: refund };
}
