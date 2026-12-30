import {
  ErrorCode,
  MODES_NEEDING_CLEARANCE,
  type AccountDto,
  type CursorPageMeta,
  type PaymentBounceInput,
  type PaymentClearInput,
  type PaymentDto,
  type PaymentListQuery,
  type PaymentRecordInput,
  type PaymentReverseInput,
  type PaymentSummaryDto,
  type SystemAccountKey,
} from '@buildora/shared';
import { Prisma, type PrismaClient } from '../../database/prisma.js';
import { withTenant, type TenantTx } from '../../database/tenant.js';
import { AppError, NotFoundError } from '../../shared/errors/app-error.js';
import { uuidv7 } from '../../shared/ids.js';
import { toCursorPage } from '../../shared/pagination.js';
import type { TenantContext } from '../../types/context.js';
import { writeAudit } from '../audit/audit.writer.js';
import { todayIn } from '../bookings/booking-pricing.js';
import { loadOrgTimeZone } from '../crm/crm-time.js';
import { versionConflict } from '../projects/projects.service.js';
import { formatSequence, nextSequenceValue } from '../sequences/document-sequence.js';
import { postEntry, reverseEntry, systemAccounts } from './ledger.js';
import {
  applyToInvoice,
  assertFinancePermission,
  assertSold,
  D,
  day,
  invalidField,
  invalidState,
  lockBookingForFinance,
  lockRows,
  memberRef,
  money,
  paymentSummarySelect,
  projectsFilter,
  toDate,
  toMember,
  toPaymentSummaryDto,
  ZERO,
  type Decimal,
} from './receivables-common.js';

export const PAYMENT_SEQUENCE_KEY = 'payment';
export const PAYMENT_NUMBER_PREFIX = 'PAY';
export const RECEIPT_SEQUENCE_KEY = 'receipt';
export const RECEIPT_NUMBER_PREFIX = 'RCT';

const paymentSelect = {
  ...paymentSummarySelect,
  bookingId: true,
  customerId: true,
  projectId: true,
  idempotencyKey: true,
  depositAccountId: true,
  bankName: true,
  clearedDate: true,
  bouncedDate: true,
  statusReason: true,
  notes: true,
  recordedByMemberId: true,
  version: true,
  depositAccount: { select: { id: true, code: true, name: true } },
  recordedBy: memberRef,
  reversedBy: memberRef,
  receipt: { select: { id: true, receiptNumber: true, issuedAt: true } },
  allocations: {
    select: {
      id: true,
      invoiceId: true,
      amount: true,
      reversedAt: true,
      invoice: { select: { invoiceNumber: true } },
    },
    orderBy: { id: 'asc' },
  },
} satisfies Prisma.PaymentSelect;

type PaymentRow = Prisma.PaymentGetPayload<{ select: typeof paymentSelect }>;

function toPaymentDto(r: PaymentRow): PaymentDto {
  const allocated = r.allocations
    .filter((a) => a.reversedAt === null)
    .reduce((s, a) => s.plus(a.amount), ZERO);
  return {
    ...toPaymentSummaryDto(r),
    bankName: r.bankName,
    depositAccount: r.depositAccount,
    clearedDate: day(r.clearedDate),
    bouncedDate: day(r.bouncedDate),
    statusReason: r.statusReason,
    notes: r.notes,
    allocatedAmount: money(allocated),
    unallocatedAmount: money(r.amount.minus(allocated)),
    allocations: r.allocations.map((a) => ({
      invoiceId: a.invoiceId,
      invoiceNumber: a.invoice.invoiceNumber,
      amount: money(a.amount),
      reversed: a.reversedAt !== null,
    })),
    receipt: r.receipt
      ? {
          id: r.receipt.id,
          receiptNumber: r.receipt.receiptNumber,
          issuedAt: r.receipt.issuedAt.toISOString(),
        }
      : null,
    recordedBy: toMember(r.recordedBy),
    reversedBy: r.reversedBy ? toMember(r.reversedBy) : null,
    version: r.version,
  };
}

const label = (r: { paymentNumber: string; booking: { bookingNumber: string } }) =>
  `${r.paymentNumber} · ${r.booking.bookingNumber}`;

const readPayment = (tx: TenantTx, id: string) =>
  tx.payment.findFirstOrThrow({ where: { id }, select: paymentSelect });

/** The same request sent again (idempotent retry) — compares what defines a payment. */
function sameRequest(row: PaymentRow, input: PaymentRecordInput): boolean {
  return (
    row.bookingId === input.bookingId &&
    row.amount.equals(D(input.amount)) &&
    row.mode === input.mode &&
    day(row.paymentDate) === input.paymentDate &&
    row.depositAccountId === input.depositAccountId &&
    (row.referenceNumber ?? null) === (input.referenceNumber ?? null)
  );
}

async function today(tx: TenantTx, organizationId: string): Promise<string> {
  return todayIn(await loadOrgTimeZone(tx, organizationId));
}

/** Plan how `amount` is applied to the booking's open demands (explicit or oldest due first). */
async function planAllocations(
  tx: TenantTx,
  ctx: TenantContext,
  bookingId: string,
  amount: Decimal,
  explicit: PaymentRecordInput['allocations'],
): Promise<{ invoiceId: string; amount: Decimal }[]> {
  if (explicit && explicit.length > 0) {
    const ids = explicit.map((a) => a.invoiceId);
    if (new Set(ids).size !== ids.length) {
      throw invalidField('allocations', 'Each demand only once');
    }
    await lockRows(tx, 'invoices', ctx.organizationId, ids);
    const invoices = await tx.invoice.findMany({
      where: { organizationId: ctx.organizationId, id: { in: ids } },
      select: { id: true, bookingId: true, status: true, total: true, paidAmount: true },
    });
    let sum = ZERO;
    const plan = explicit.map((a, index) => {
      const inv = invoices.find((i) => i.id === a.invoiceId);
      if (!inv || inv.bookingId !== bookingId) {
        throw invalidField(`allocations[${index}].invoiceId`, 'Choose a demand of this booking');
      }
      if (inv.status !== 'ISSUED' && inv.status !== 'PARTIALLY_PAID') {
        throw invalidField(`allocations[${index}].invoiceId`, 'This demand is not open');
      }
      const value = D(a.amount);
      if (value.greaterThan(inv.total.minus(inv.paidAmount))) {
        throw invalidField(
          `allocations[${index}].amount`,
          'More than is outstanding on the demand',
        );
      }
      sum = sum.plus(value);
      return { invoiceId: inv.id, amount: value };
    });
    if (sum.greaterThan(amount)) {
      throw invalidField('allocations', 'The allocations exceed the payment amount');
    }
    return plan;
  }
  const open = await tx.invoice.findMany({
    where: {
      organizationId: ctx.organizationId,
      bookingId,
      status: { in: ['ISSUED', 'PARTIALLY_PAID'] },
    },
    select: { id: true },
  });
  await lockRows(
    tx,
    'invoices',
    ctx.organizationId,
    open.map((i) => i.id),
  );
  const invoices = await tx.invoice.findMany({
    where: { organizationId: ctx.organizationId, id: { in: open.map((i) => i.id) } },
    select: { id: true, total: true, paidAmount: true },
    orderBy: [{ dueDate: 'asc' }, { id: 'asc' }],
  });
  let left = amount;
  const plan: { invoiceId: string; amount: Decimal }[] = [];
  for (const inv of invoices) {
    if (left.isZero()) break;
    const step = Prisma.Decimal.min(left, inv.total.minus(inv.paidAmount));
    if (step.greaterThan(0)) {
      plan.push({ invoiceId: inv.id, amount: step });
      left = left.minus(step);
    }
  }
  return plan;
}

/**
 * A payment clears: receipt (gapless RCT number) and the posting
 * Dr deposit account amount / Cr Customer receivables (applied) + Unallocated receipts (rest).
 */
async function settleClearance(
  tx: TenantTx,
  ctx: TenantContext,
  payment: PaymentRow,
  clearedDate: string,
): Promise<void> {
  const number = await nextSequenceValue(tx, ctx.organizationId, RECEIPT_SEQUENCE_KEY);
  await tx.receipt.create({
    data: {
      id: uuidv7(),
      organizationId: ctx.organizationId,
      receiptNumber: formatSequence(RECEIPT_NUMBER_PREFIX, number),
      paymentId: payment.id,
      issuedByMemberId: ctx.memberId,
    },
    select: { id: true },
  });
  const accounts = await systemAccounts(tx, ctx.organizationId);
  const applied = payment.allocations
    .filter((a) => a.reversedAt === null)
    .reduce((s, a) => s.plus(a.amount), ZERO);
  const tags = {
    projectId: payment.projectId,
    customerId: payment.customerId,
    bookingId: payment.bookingId,
  };
  await postEntry(tx, ctx, {
    entryDate: clearedDate,
    narration: `Payment ${payment.paymentNumber} · ${payment.booking.bookingNumber}`,
    sourceType: 'PAYMENT',
    sourceId: payment.id,
    lines: [
      { accountId: payment.depositAccountId, debit: payment.amount, ...tags },
      { accountId: accounts.CUSTOMER_RECEIVABLE, credit: applied, ...tags },
      { accountId: accounts.CUSTOMER_DEPOSIT, credit: payment.amount.minus(applied), ...tags },
    ],
  });
}

/**
 * Undo a payment's effect (bounce / reversal): its allocations are marked reversed and
 * taken back from the demands and instalments; a cleared payment's posting is reversed.
 */
async function unwind(
  tx: TenantTx,
  ctx: TenantContext,
  payment: PaymentRow,
  entryDate: string,
  narration: string,
): Promise<void> {
  const active = payment.allocations.filter((a) => a.reversedAt === null);
  await lockRows(
    tx,
    'invoices',
    ctx.organizationId,
    active.map((a) => a.invoiceId),
  );
  const now = new Date();
  for (const a of active) {
    await tx.paymentAllocation.update({
      where: { id: a.id },
      data: { reversedAt: now },
      select: { id: true },
    });
    await applyToInvoice(tx, ctx.organizationId, a.invoiceId, a.amount.negated());
  }
  if (payment.status === 'CLEARED') {
    const entry = await tx.journalEntry.findFirst({
      where: {
        organizationId: ctx.organizationId,
        sourceType: 'PAYMENT',
        sourceId: payment.id,
        status: 'POSTED',
      },
      select: { id: true },
    });
    if (entry) {
      await reverseEntry(tx, ctx, entry.id, {
        entryDate,
        narration,
        sourceType: 'PAYMENT_REVERSAL',
        sourceId: payment.id,
      });
    }
  }
}

/** Lock a payment for a change: booking → payment (finance lock order). */
async function lockPayment(
  tx: TenantTx,
  ctx: TenantContext,
  paymentId: string,
  key: 'finance.payment.record' | 'finance.payment.reverse',
): Promise<PaymentRow> {
  const ref = await tx.payment.findFirst({
    where: { id: paymentId, organizationId: ctx.organizationId },
    select: { bookingId: true, projectId: true },
  });
  if (!ref) throw new NotFoundError('Payment not found.');
  assertFinancePermission(ctx, ref.projectId, key, 'Payment not found.');
  const booking = await lockBookingForFinance(tx, ctx, ref.bookingId);
  await lockRows(tx, 'payments', ctx.organizationId, [paymentId]);
  const payment = await readPayment(tx, paymentId);
  // Once a booking is cancelled or transferred its money was settled (refund computed):
  // undoing a cleared payment afterwards needs an accountant's manual journal instead.
  if (key === 'finance.payment.reverse' || payment.status === 'CLEARED') {
    if (
      payment.status === 'CLEARED' &&
      !['CONFIRMED', 'AGREEMENT_SIGNED', 'REGISTERED'].includes(booking.status)
    ) {
      throw invalidState('This booking is closed; correct its money with a manual journal entry.');
    }
  }
  return payment;
}

export function createPaymentsService(prisma: PrismaClient) {
  return {
    async list(
      ctx: TenantContext,
      query: PaymentListQuery,
    ): Promise<{ items: PaymentSummaryDto[]; meta: CursorPageMeta }> {
      return withTenant(prisma, ctx, async (tx) => {
        const q = query.q;
        const rows = await tx.payment.findMany({
          where: {
            organizationId: ctx.organizationId,
            AND: [
              projectsFilter(ctx, 'finance.payment.view'),
              query.projectId ? { projectId: query.projectId } : {},
              query.bookingId ? { bookingId: query.bookingId } : {},
              query.customerId ? { customerId: query.customerId } : {},
              query.status?.length ? { status: { in: query.status } } : {},
              query.mode?.length ? { mode: { in: query.mode } } : {},
              query.from ? { paymentDate: { gte: toDate(query.from) } } : {},
              query.to ? { paymentDate: { lte: toDate(query.to) } } : {},
              q
                ? {
                    OR: [
                      { paymentNumber: { contains: q, mode: 'insensitive' } },
                      { referenceNumber: { contains: q, mode: 'insensitive' } },
                      { booking: { bookingNumber: { contains: q, mode: 'insensitive' } } },
                      { customer: { fullName: { contains: q, mode: 'insensitive' } } },
                      { customer: { customerCode: { contains: q, mode: 'insensitive' } } },
                      { receipt: { is: { receiptNumber: { contains: q, mode: 'insensitive' } } } },
                    ],
                  }
                : {},
              query.cursor ? { id: { lt: query.cursor } } : {},
            ],
          },
          select: paymentSummarySelect,
          orderBy: { id: 'desc' },
          take: query.pageSize + 1,
        });
        const page = toCursorPage(rows, query);
        return { items: page.items.map(toPaymentSummaryDto), meta: page.meta };
      });
    },

    async get(ctx: TenantContext, paymentId: string): Promise<PaymentDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const row = await tx.payment.findFirst({
          where: { id: paymentId, organizationId: ctx.organizationId },
          select: paymentSelect,
        });
        if (!row) throw new NotFoundError('Payment not found.');
        assertFinancePermission(ctx, row.projectId, 'finance.payment.view', 'Payment not found.');
        return toPaymentDto(row);
      });
    },

    /** Active bank and cash accounts money can be received into. */
    async depositAccounts(ctx: TenantContext): Promise<AccountDto[]> {
      return withTenant(prisma, ctx, async (tx) => {
        await systemAccounts(tx, ctx.organizationId);
        const rows = await tx.account.findMany({
          where: { organizationId: ctx.organizationId, isDepositAccount: true, isActive: true },
          select: {
            id: true,
            code: true,
            name: true,
            type: true,
            parentId: true,
            systemKey: true,
            isDepositAccount: true,
            isActive: true,
            version: true,
          },
          orderBy: { code: 'asc' },
        });
        return rows.map((r) => ({ ...r, systemKey: r.systemKey as SystemAccountKey | null }));
      });
    },

    /**
     * Record money received (docs/DATABASE_SCHEMA.md §9). Idempotent on the
     * Idempotency-Key header: a retry returns the original payment (`created: false`);
     * the same key with different details is a conflict. Same-key requests are serialised
     * with a transaction advisory lock, so parallel retries never create two payments.
     */
    async record(
      ctx: TenantContext,
      idempotencyKey: string,
      input: PaymentRecordInput,
    ): Promise<{ payment: PaymentDto; created: boolean }> {
      return withTenant(prisma, ctx, async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`payment:${ctx.organizationId}:${idempotencyKey}`}, 0))`;
        const existing = await tx.payment.findFirst({
          where: { organizationId: ctx.organizationId, idempotencyKey },
          select: paymentSelect,
        });
        if (existing) {
          assertFinancePermission(
            ctx,
            existing.projectId,
            'finance.payment.record',
            'Payment not found.',
          );
          if (!sameRequest(existing, input)) {
            throw new AppError(
              ErrorCode.CONFLICT,
              'This Idempotency-Key was already used for a different payment.',
            );
          }
          return { payment: toPaymentDto(existing), created: false };
        }

        const ref = await tx.booking.findFirst({
          where: { id: input.bookingId, organizationId: ctx.organizationId },
          select: { projectId: true },
        });
        if (!ref) throw invalidField('bookingId', 'Choose an existing booking');
        assertFinancePermission(ctx, ref.projectId, 'finance.payment.record', 'Booking not found.');
        const booking = await lockBookingForFinance(tx, ctx, input.bookingId);
        assertSold(booking);
        const todayDate = await today(tx, ctx.organizationId);
        if (input.paymentDate > todayDate)
          throw invalidField('paymentDate', 'Cannot be in the future');
        const needsClearance = MODES_NEEDING_CLEARANCE.includes(input.mode);
        const cleared = input.cleared ?? !needsClearance;
        if (cleared && needsClearance) {
          throw invalidField('cleared', 'Cheques are recorded first and cleared on the bank date');
        }
        await systemAccounts(tx, ctx.organizationId);
        const deposit = await tx.account.findFirst({
          where: { id: input.depositAccountId, organizationId: ctx.organizationId },
          select: { isDepositAccount: true, isActive: true },
        });
        if (!deposit?.isDepositAccount || !deposit.isActive) {
          throw invalidField('depositAccountId', 'Choose an active bank or cash account');
        }

        const amount = D(input.amount);
        const plan = await planAllocations(tx, ctx, booking.id, amount, input.allocations);
        const number = await nextSequenceValue(tx, ctx.organizationId, PAYMENT_SEQUENCE_KEY);
        const id = uuidv7();
        await tx.payment.create({
          data: {
            id,
            organizationId: ctx.organizationId,
            paymentNumber: formatSequence(PAYMENT_NUMBER_PREFIX, number),
            idempotencyKey,
            bookingId: booking.id,
            customerId: booking.customerId,
            projectId: booking.projectId,
            depositAccountId: input.depositAccountId,
            amount,
            mode: input.mode,
            referenceNumber: input.referenceNumber,
            bankName: input.bankName,
            paymentDate: toDate(input.paymentDate),
            status: cleared ? 'CLEARED' : 'RECORDED',
            clearedDate: cleared ? toDate(input.paymentDate) : null,
            notes: input.notes,
            recordedByMemberId: ctx.memberId,
          },
          select: { id: true },
        });
        for (const a of plan) {
          await tx.paymentAllocation.create({
            data: {
              id: uuidv7(),
              organizationId: ctx.organizationId,
              paymentId: id,
              invoiceId: a.invoiceId,
              amount: a.amount,
            },
            select: { id: true },
          });
          await applyToInvoice(tx, ctx.organizationId, a.invoiceId, a.amount);
        }
        if (cleared) await settleClearance(tx, ctx, await readPayment(tx, id), input.paymentDate);
        const row = await readPayment(tx, id);
        await writeAudit(tx, ctx, {
          action: 'payment.recorded',
          entityType: 'payment',
          entityId: id,
          entityLabel: label(row),
          after: {
            amount: money(amount),
            mode: input.mode,
            paymentDate: input.paymentDate,
            status: row.status,
            allocated: money(plan.reduce((s, a) => s.plus(a.amount), ZERO)),
            receipt: row.receipt?.receiptNumber ?? null,
          },
        });
        return { payment: toPaymentDto(row), created: true };
      });
    },

    /** A recorded cheque cleared on `clearedDate`: receipt and posting. */
    async clear(
      ctx: TenantContext,
      paymentId: string,
      input: PaymentClearInput,
    ): Promise<PaymentDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const payment = await lockPayment(tx, ctx, paymentId, 'finance.payment.record');
        if (payment.status !== 'RECORDED')
          throw invalidState('Only payments awaiting clearance can be cleared.');
        if (payment.version !== input.version) throw versionConflict();
        const todayDate = await today(tx, ctx.organizationId);
        if (input.clearedDate > todayDate)
          throw invalidField('clearedDate', 'Cannot be in the future');
        if (input.clearedDate < (day(payment.paymentDate) ?? '')) {
          throw invalidField('clearedDate', 'Cannot be before the payment date');
        }
        const updated = await tx.payment.updateMany({
          where: { id: payment.id, organizationId: ctx.organizationId, version: input.version },
          data: {
            status: 'CLEARED',
            clearedDate: toDate(input.clearedDate),
            version: { increment: 1 },
          },
        });
        if (updated.count === 0) throw versionConflict();
        await settleClearance(tx, ctx, payment, input.clearedDate);
        const row = await readPayment(tx, payment.id);
        await writeAudit(tx, ctx, {
          action: 'payment.cleared',
          entityType: 'payment',
          entityId: payment.id,
          entityLabel: label(row),
          before: { status: 'RECORDED' },
          after: {
            status: 'CLEARED',
            clearedDate: input.clearedDate,
            receipt: row.receipt?.receiptNumber ?? null,
          },
        });
        return toPaymentDto(row);
      });
    },

    /** A cheque bounced (before or after clearing): everything it did is undone. */
    async bounce(
      ctx: TenantContext,
      paymentId: string,
      input: PaymentBounceInput,
    ): Promise<PaymentDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const payment = await lockPayment(tx, ctx, paymentId, 'finance.payment.record');
        if (payment.status !== 'RECORDED' && payment.status !== 'CLEARED') {
          throw invalidState('Only recorded or cleared payments can bounce.');
        }
        if (payment.version !== input.version) throw versionConflict();
        const todayDate = await today(tx, ctx.organizationId);
        if (input.bouncedDate > todayDate)
          throw invalidField('bouncedDate', 'Cannot be in the future');
        if (input.bouncedDate < (day(payment.paymentDate) ?? '')) {
          throw invalidField('bouncedDate', 'Cannot be before the payment date');
        }
        await unwind(
          tx,
          ctx,
          payment,
          input.bouncedDate,
          `Payment ${payment.paymentNumber} bounced: ${input.reason}`,
        );
        const updated = await tx.payment.updateMany({
          where: { id: payment.id, organizationId: ctx.organizationId, version: input.version },
          data: {
            status: 'BOUNCED',
            bouncedDate: toDate(input.bouncedDate),
            statusReason: input.reason,
            version: { increment: 1 },
          },
        });
        if (updated.count === 0) throw versionConflict();
        const row = await readPayment(tx, payment.id);
        await writeAudit(tx, ctx, {
          action: 'payment.bounced',
          entityType: 'payment',
          entityId: payment.id,
          entityLabel: label(row),
          before: { status: payment.status },
          after: { status: 'BOUNCED', bouncedDate: input.bouncedDate, reason: input.reason },
        });
        return toPaymentDto(row);
      });
    },

    /**
     * Reverse a cleared payment (finance.payment.reverse). Four-eyes: the member who
     * recorded it cannot reverse it.
     */
    async reverse(
      ctx: TenantContext,
      paymentId: string,
      input: PaymentReverseInput,
    ): Promise<PaymentDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const payment = await lockPayment(tx, ctx, paymentId, 'finance.payment.reverse');
        if (payment.status !== 'CLEARED')
          throw invalidState('Only cleared payments can be reversed.');
        if (payment.version !== input.version) throw versionConflict();
        if (payment.recordedByMemberId === ctx.memberId) {
          throw new AppError(
            ErrorCode.FORBIDDEN,
            'Someone other than the person who recorded it must reverse a payment.',
          );
        }
        const todayDate = await today(tx, ctx.organizationId);
        await unwind(
          tx,
          ctx,
          payment,
          todayDate,
          `Payment ${payment.paymentNumber} reversed: ${input.reason}`,
        );
        const updated = await tx.payment.updateMany({
          where: { id: payment.id, organizationId: ctx.organizationId, version: input.version },
          data: {
            status: 'REVERSED',
            statusReason: input.reason,
            reversedByMemberId: ctx.memberId,
            version: { increment: 1 },
          },
        });
        if (updated.count === 0) throw versionConflict();
        const row = await readPayment(tx, payment.id);
        await writeAudit(tx, ctx, {
          action: 'payment.reversed',
          entityType: 'payment',
          entityId: payment.id,
          entityLabel: label(row),
          before: { status: 'CLEARED' },
          after: { status: 'REVERSED', reason: input.reason },
        });
        return toPaymentDto(row);
      });
    },
  };
}

export type PaymentsService = ReturnType<typeof createPaymentsService>;
