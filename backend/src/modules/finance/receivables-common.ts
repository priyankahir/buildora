import {
  ErrorCode,
  type InvoiceStatus,
  type InvoiceSummaryDto,
  type PaymentSummaryDto,
  type PermissionKey,
} from '@buildora/shared';
import { Prisma } from '../../database/prisma.js';
import type { TenantTx } from '../../database/tenant.js';
import { AppError, NotFoundError } from '../../shared/errors/app-error.js';
import type { TenantContext } from '../../types/context.js';
import { hasProjectPermission, projectsWith } from '../authz/project-access.js';

/**
 * Shared helpers of customer receivables (demands, payments, allocations).
 *
 * Lock order inside finance: BOOKING → INVOICES (by id) → SCHEDULE ITEMS (by id) →
 * PAYMENT. The bookings module locks UNIT → BOOKING and only then calls the finance
 * hooks, so the two orders never cross.
 */

export type Decimal = Prisma.Decimal;
export const D = (v: string | number | Prisma.Decimal) => new Prisma.Decimal(v);
export const ZERO = new Prisma.Decimal(0);
export const paise = (v: Decimal) => v.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
export const money = (v: Decimal) => v.toFixed(2);
export const day = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;
export const toDate = (isoDate: string) => new Date(`${isoDate}T00:00:00.000Z`);

/** Bookings that are sold (demands and payments are only made for these). */
export const SOLD_STATUSES = ['CONFIRMED', 'AGREEMENT_SIGNED', 'REGISTERED'] as const;

/** Demands money can still be applied to. */
export const OPEN_INVOICE_STATUSES = ['ISSUED', 'PARTIALLY_PAID'] as const;

export function invalidState(message: string): AppError {
  return new AppError(ErrorCode.INVALID_STATE, message);
}

export function invalidField(field: string, message: string): AppError {
  return new AppError(ErrorCode.VALIDATION_FAILED, 'Some fields are invalid.', {
    details: [{ field, message }],
  });
}

/** Keys that make a booking's money visible (404 for members holding none of them). */
const VISIBLE_WITH: PermissionKey[] = [
  'finance.invoice.view',
  'finance.payment.view',
  'booking.view',
];

/**
 * Finance records belong to the booking's project (read from the database). Members who
 * cannot see that project's bookings or money get 404; those who can but lack `key` 403.
 */
export function assertFinancePermission(
  ctx: TenantContext,
  projectId: string,
  key: PermissionKey,
  notFound: string,
): void {
  if (hasProjectPermission(ctx, projectId, key)) return;
  if (!VISIBLE_WITH.some((k) => hasProjectPermission(ctx, projectId, k))) {
    throw new NotFoundError(notFound);
  }
  throw new AppError(ErrorCode.FORBIDDEN, 'You do not have permission to do this.');
}

/** Prisma filter: records of projects where the member holds `key`. */
export function projectsFilter(
  ctx: TenantContext,
  key: PermissionKey,
): { projectId?: { in: string[] } } {
  const scope = projectsWith(ctx, key);
  return scope === 'all' ? {} : { projectId: { in: scope } };
}

/** Lock a booking row and read what finance needs (404 when it does not exist here). */
export async function lockBookingForFinance(tx: TenantTx, ctx: TenantContext, bookingId: string) {
  await tx.$queryRaw`SELECT id FROM bookings
                     WHERE id = ${bookingId}::uuid AND organization_id = ${ctx.organizationId}::uuid
                     FOR UPDATE`;
  const booking = await tx.booking.findFirst({
    where: { id: bookingId, organizationId: ctx.organizationId },
    select: {
      id: true,
      bookingNumber: true,
      status: true,
      projectId: true,
      customerId: true,
      agreementValue: true,
    },
  });
  if (!booking) throw new NotFoundError('Booking not found.');
  return booking;
}

export function assertSold(booking: { status: string }): void {
  if (!(SOLD_STATUSES as readonly string[]).includes(booking.status)) {
    throw invalidState('Demands and payments are only possible for confirmed bookings.');
  }
}

/** Lock rows of a table FOR UPDATE in id order (deadlock-free across requests). */
export async function lockRows(
  tx: TenantTx,
  table: 'invoices' | 'booking_schedule_items' | 'payments',
  organizationId: string,
  ids: string[],
): Promise<void> {
  if (ids.length === 0) return;
  const sorted = [...new Set(ids)].sort();
  // One tagged query per table (raw SQL with an interpolated table name is forbidden).
  if (table === 'invoices') {
    await tx.$queryRaw`SELECT id FROM invoices WHERE organization_id = ${organizationId}::uuid
                       AND id = ANY(${sorted}::uuid[]) ORDER BY id FOR UPDATE`;
  } else if (table === 'payments') {
    await tx.$queryRaw`SELECT id FROM payments WHERE organization_id = ${organizationId}::uuid
                       AND id = ANY(${sorted}::uuid[]) ORDER BY id FOR UPDATE`;
  } else {
    await tx.$queryRaw`SELECT id FROM booking_schedule_items WHERE organization_id = ${organizationId}::uuid
                       AND id = ANY(${sorted}::uuid[]) ORDER BY id FOR UPDATE`;
  }
}

export function invoiceStatusFor(paid: Decimal, total: Decimal): InvoiceStatus {
  if (paid.greaterThanOrEqualTo(total)) return 'PAID';
  return paid.greaterThan(0) ? 'PARTIALLY_PAID' : 'ISSUED';
}

/**
 * Apply (+) or take back (−) part of a payment on a demand. Money fills the demand's
 * lines in order (first instalment first) and is taken back from the last line paid
 * (LIFO), which mirrors the fill order exactly. The linked schedule instalments follow:
 * PAID when fully covered, PARTIALLY_PAID when partly, DEMANDED when nothing is left.
 * The caller holds the invoice lock. A CANCELLED demand keeps its status.
 */
export async function applyToInvoice(
  tx: TenantTx,
  organizationId: string,
  invoiceId: string,
  delta: Decimal,
): Promise<void> {
  const invoice = await tx.invoice.findFirstOrThrow({
    where: { id: invoiceId, organizationId },
    select: {
      id: true,
      status: true,
      total: true,
      paidAmount: true,
      items: {
        select: { id: true, amount: true, gstAmount: true, paidAmount: true, scheduleItemId: true },
        orderBy: { sortOrder: 'asc' },
      },
    },
  });
  const newPaid = invoice.paidAmount.plus(delta);
  if (newPaid.isNegative() || newPaid.greaterThan(invoice.total)) {
    throw invalidState('The amount does not fit the demand.');
  }
  const items = delta.isNegative() ? [...invoice.items].reverse() : invoice.items;
  let left = delta.abs();
  for (const item of items) {
    if (left.isZero()) break;
    const room = delta.isNegative()
      ? item.paidAmount
      : item.amount.plus(item.gstAmount).minus(item.paidAmount);
    const step = Prisma.Decimal.min(room, left);
    if (step.isZero()) continue;
    left = left.minus(step);
    const signed = delta.isNegative() ? step.negated() : step;
    const itemPaid = item.paidAmount.plus(signed);
    await tx.invoiceItem.update({
      where: { id: item.id },
      data: { paidAmount: itemPaid },
      select: { id: true },
    });
    if (item.scheduleItemId) {
      const schedule = await tx.bookingScheduleItem.findFirstOrThrow({
        where: { id: item.scheduleItemId, organizationId },
        select: { amount: true, gstAmount: true, paidAmount: true, status: true },
      });
      const schedulePaid = schedule.paidAmount.plus(signed);
      const due = schedule.amount.plus(schedule.gstAmount);
      await tx.bookingScheduleItem.update({
        where: { id: item.scheduleItemId },
        data: {
          paidAmount: schedulePaid,
          // A cancelled instalment (booking cancelled) stays cancelled.
          ...(schedule.status === 'CANCELLED'
            ? {}
            : {
                status: schedulePaid.greaterThanOrEqualTo(due)
                  ? 'PAID'
                  : schedulePaid.greaterThan(0)
                    ? 'PARTIALLY_PAID'
                    : 'DEMANDED',
              }),
        },
        select: { id: true },
      });
    }
  }
  if (!left.isZero()) throw invalidState('The amount does not fit the demand lines.');
  await tx.invoice.update({
    where: { id: invoice.id },
    data: {
      paidAmount: newPaid,
      ...(invoice.status === 'CANCELLED'
        ? {}
        : { status: invoiceStatusFor(newPaid, invoice.total) }),
      version: { increment: 1 },
    },
    select: { id: true },
  });
}

// ─── Summaries ───────────────────────────────────────────────────────────────────

export const invoiceSummarySelect = {
  id: true,
  invoiceNumber: true,
  status: true,
  issueDate: true,
  dueDate: true,
  total: true,
  paidAmount: true,
  createdAt: true,
  booking: { select: { id: true, bookingNumber: true } },
  customer: { select: { id: true, customerCode: true, fullName: true } },
  project: { select: { id: true, code: true, name: true } },
} satisfies Prisma.InvoiceSelect;

export type InvoiceSummaryRow = Prisma.InvoiceGetPayload<{ select: typeof invoiceSummarySelect }>;

export function toInvoiceSummaryDto(r: InvoiceSummaryRow, today: string): InvoiceSummaryDto {
  const open = r.status === 'ISSUED' || r.status === 'PARTIALLY_PAID';
  const outstanding = open ? r.total.minus(r.paidAmount) : ZERO;
  const dueDate = day(r.dueDate) ?? '';
  return {
    id: r.id,
    invoiceNumber: r.invoiceNumber,
    status: r.status,
    booking: r.booking,
    customer: r.customer,
    project: r.project,
    issueDate: day(r.issueDate),
    dueDate,
    total: money(r.total),
    paidAmount: money(r.paidAmount),
    outstanding: money(outstanding),
    overdue: open && dueDate < today,
    createdAt: r.createdAt.toISOString(),
  };
}

export const paymentSummarySelect = {
  id: true,
  paymentNumber: true,
  status: true,
  amount: true,
  mode: true,
  referenceNumber: true,
  paymentDate: true,
  createdAt: true,
  booking: { select: { id: true, bookingNumber: true } },
  customer: { select: { id: true, customerCode: true, fullName: true } },
  project: { select: { id: true, code: true, name: true } },
  receipt: { select: { receiptNumber: true } },
} satisfies Prisma.PaymentSelect;

export type PaymentSummaryRow = Prisma.PaymentGetPayload<{ select: typeof paymentSummarySelect }>;

export function toPaymentSummaryDto(r: PaymentSummaryRow): PaymentSummaryDto {
  return {
    id: r.id,
    paymentNumber: r.paymentNumber,
    status: r.status,
    booking: r.booking,
    customer: r.customer,
    project: r.project,
    amount: money(r.amount),
    mode: r.mode,
    referenceNumber: r.referenceNumber,
    paymentDate: day(r.paymentDate) ?? '',
    receiptNumber: r.receipt?.receiptNumber ?? null,
    createdAt: r.createdAt.toISOString(),
  };
}

export const memberRef = { select: { id: true, user: { select: { fullName: true } } } } as const;
export const toMember = (m: { id: string; user: { fullName: string } }) => ({
  id: m.id,
  name: m.user.fullName,
});
