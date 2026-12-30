import {
  BANK_TRANSFER_MODES,
  ErrorCode,
  PAYABLE_BILL_STATUSES,
  VENDOR_PAYMENT_STATUSES,
  type CursorPageMeta,
  type PayablesListQuery,
  type PayablesReasonInput,
  type PayablesVersionInput,
  type VendorPaymentDetailDto,
  type VendorPaymentDto,
  type VendorPaymentInput,
  type VendorPaymentPaidInput,
  type VendorPaymentStatus,
} from '@buildora/shared';
import type { Prisma, PrismaClient } from '../../database/prisma.js';
import { withTenant, type TenantTx } from '../../database/tenant.js';
import { AppError, NotFoundError } from '../../shared/errors/app-error.js';
import { uuidv7 } from '../../shared/ids.js';
import { toCursorPage } from '../../shared/pagination.js';
import type { TenantContext } from '../../types/context.js';
import { approvalFor, cancelApproval, openApproval } from '../approvals/approval-engine.js';
import type { ApprovalHandler } from '../approvals/approvals.service.js';
import { writeAudit } from '../audit/audit.writer.js';
import { invalidField } from '../bookings/booking-common.js';
import { toMemberRef } from '../customers/customers.mapper.js';
import { postEntry, reverseEntry, systemAccounts } from '../finance/ledger.js';
import { versionConflict } from '../projects/projects.service.js';
import { formatSequence, nextSequenceValue } from '../sequences/document-sequence.js';
import { assertVendorNotArchived, loadVendor, vendorLabel } from '../vendors/vendor-access.js';
import {
  D,
  ZERO,
  assertPayFromAccount,
  dateOnly,
  forbidden,
  invalidState,
  orgToday,
} from './payables-common.js';
import { journalRef, toPaymentDto } from './payables.mapper.js';
import {
  findPayment,
  heldByBill,
  lockBills,
  lockRow,
  paymentSelect,
  type PaymentRow,
} from './payables.repository.js';

async function loadPayment(tx: TenantTx, ctx: TenantContext, id: string): Promise<PaymentRow> {
  const row = await findPayment(tx, ctx.organizationId, id);
  if (!row) throw new NotFoundError('Vendor payment not found.');
  return row;
}

async function lockPayment(tx: TenantTx, ctx: TenantContext, id: string): Promise<PaymentRow> {
  await lockRow(tx, 'vendor_payments', ctx.organizationId, id);
  return loadPayment(tx, ctx, id);
}

async function lockPending(tx: TenantTx, ctx: TenantContext, id: string): Promise<PaymentRow> {
  const row = await lockPayment(tx, ctx, id);
  if (row.status !== 'PENDING_APPROVAL') {
    throw invalidState('Only a payment waiting for approval can change this way.');
  }
  return row;
}

async function paymentDetail(
  tx: TenantTx,
  ctx: TenantContext,
  row: PaymentRow,
): Promise<VendorPaymentDetailDto> {
  return {
    ...toPaymentDto(row),
    notes: row.notes,
    allocations: row.allocations.map((a) => ({ bill: a.bill, amount: a.amount.toFixed(2) })),
    approval: await approvalFor(tx, ctx, 'VENDOR_PAYMENT', row.id),
    paidBy: row.paidBy ? toMemberRef(row.paidBy) : null,
    paidAt: row.paidAt?.toISOString() ?? null,
    reversedBy: row.reversedBy ? toMemberRef(row.reversedBy) : null,
    statusReason: row.statusReason,
    journal: journalRef(row.journalEntry),
    reversalJournal: journalRef(row.reversalJournal),
  };
}

const label = (row: { paymentNumber: string; vendor: { name: string } }) =>
  `${row.paymentNumber} · ${row.vendor.name}`;

/** Same request as the stored payment (a retry with the same Idempotency-Key)? */
function sameRequest(row: PaymentRow, input: VendorPaymentInput): boolean {
  const stored = new Map(row.allocations.map((a) => [a.billId, a.amount]));
  return (
    row.vendorId === input.vendorId &&
    row.mode === input.mode &&
    row.paidFromAccountId === input.paidFromAccountId &&
    stored.size === input.allocations.length &&
    input.allocations.every((a) => stored.get(a.billId)?.equals(D(a.amount)) ?? false)
  );
}

/** Change the paid amount of the payment's bills by ±allocation and set their status. */
async function applyToBills(
  tx: TenantTx,
  ctx: TenantContext,
  row: PaymentRow,
  sign: 1 | -1,
): Promise<void> {
  await lockBills(
    tx,
    ctx.organizationId,
    row.allocations.map((a) => a.billId),
  );
  for (const a of row.allocations) {
    const bill = await tx.vendorBill.findFirstOrThrow({
      where: { organizationId: ctx.organizationId, id: a.billId },
      select: { paidAmount: true, payableAmount: true },
    });
    const paid = sign === 1 ? bill.paidAmount.add(a.amount) : bill.paidAmount.sub(a.amount);
    if (paid.lt(0) || paid.gt(bill.payableAmount)) {
      throw invalidState('The bill amounts no longer match this payment.');
    }
    await tx.vendorBill.updateMany({
      where: { organizationId: ctx.organizationId, id: a.billId },
      data: {
        paidAmount: paid,
        status: paid.eq(bill.payableAmount) ? 'PAID' : paid.gt(0) ? 'PARTIALLY_PAID' : 'POSTED',
        version: { increment: 1 },
      },
    });
  }
}

/** What the approvals engine does when a vendor payment is decided. */
export const vendorPaymentApprovalHandler: ApprovalHandler = {
  async onApproved(tx, ctx, paymentId) {
    const row = await lockPending(tx, ctx, paymentId);
    await tx.vendorPayment.updateMany({
      where: { organizationId: ctx.organizationId, id: row.id },
      data: { status: 'APPROVED', decidedAt: new Date(), version: { increment: 1 } },
    });
    await writeAudit(tx, ctx, {
      action: 'vendor_payment.approved',
      entityType: 'vendor_payment',
      entityId: row.id,
      entityLabel: label(row),
    });
  },
  async onRejected(tx, ctx, paymentId, reason) {
    const row = await lockPending(tx, ctx, paymentId);
    await tx.vendorPayment.updateMany({
      where: { organizationId: ctx.organizationId, id: row.id },
      data: {
        status: 'REJECTED',
        statusReason: reason,
        decidedAt: new Date(),
        version: { increment: 1 },
      },
    });
    await writeAudit(tx, ctx, {
      action: 'vendor_payment.rejected',
      entityType: 'vendor_payment',
      entityId: row.id,
      entityLabel: label(row),
      after: { reason },
    });
  },
};

export function createVendorPaymentsService(prisma: PrismaClient) {
  return {
    async list(
      ctx: TenantContext,
      query: PayablesListQuery,
    ): Promise<{ items: VendorPaymentDto[]; meta: CursorPageMeta }> {
      return withTenant(prisma, ctx, async (tx) => {
        const status = (VENDOR_PAYMENT_STATUSES as readonly string[]).includes(query.status ?? '')
          ? (query.status as VendorPaymentStatus)
          : undefined;
        const where: Prisma.VendorPaymentWhereInput = {
          AND: [
            { organizationId: ctx.organizationId },
            status ? { status } : {},
            query.vendorId ? { vendorId: query.vendorId } : {},
            query.q ? { paymentNumber: { contains: query.q, mode: 'insensitive' } } : {},
            query.cursor ? { id: { lt: query.cursor } } : {},
          ],
        };
        const rows = await tx.vendorPayment.findMany({
          where,
          orderBy: { id: 'desc' },
          take: query.pageSize + 1,
          select: paymentSelect,
        });
        const page = toCursorPage(rows, query);
        return { items: page.items.map(toPaymentDto), meta: page.meta };
      });
    },

    async get(ctx: TenantContext, id: string): Promise<VendorPaymentDetailDto> {
      return withTenant(prisma, ctx, async (tx) =>
        paymentDetail(tx, ctx, await loadPayment(tx, ctx, id)),
      );
    },

    /**
     * Prepare a payment against posted bills of one vendor; it waits for approval. Idempotent
     * on the Idempotency-Key header (a retry returns the original payment). Bills are locked
     * in id order and their outstanding amount (payable − paid − held by other payments) is
     * checked, so two payments can never pay the same amount twice.
     */
    async create(
      ctx: TenantContext,
      idempotencyKey: string,
      input: VendorPaymentInput,
    ): Promise<{ payment: VendorPaymentDetailDto; created: boolean }> {
      return withTenant(prisma, ctx, async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`vendor-payment:${ctx.organizationId}:${idempotencyKey}`}, 0))`;
        const existing = await tx.vendorPayment.findFirst({
          where: { organizationId: ctx.organizationId, idempotencyKey },
          select: paymentSelect,
        });
        if (existing) {
          if (!sameRequest(existing, input)) {
            throw new AppError(
              ErrorCode.CONFLICT,
              'This Idempotency-Key was already used for a different payment.',
            );
          }
          return { payment: await paymentDetail(tx, ctx, existing), created: false };
        }

        const vendor = await loadVendor(tx, ctx, input.vendorId);
        assertVendorNotArchived(vendor);
        await assertPayFromAccount(tx, ctx, input.paidFromAccountId);
        let bankAccountId: string | null = null;
        if (BANK_TRANSFER_MODES.includes(input.mode)) {
          const account = await tx.vendorBankAccount.findFirst({
            where: { organizationId: ctx.organizationId, vendorId: vendor.id, status: 'ACTIVE' },
            select: { id: true },
          });
          if (!account) {
            throw invalidField(
              'mode',
              'This vendor has no approved bank account; pay by cheque or approve an account first',
            );
          }
          bankAccountId = account.id;
        }

        const billIds = input.allocations.map((a) => a.billId);
        await lockBills(tx, ctx.organizationId, billIds);
        const bills = await tx.vendorBill.findMany({
          where: { organizationId: ctx.organizationId, id: { in: billIds } },
          select: {
            id: true,
            billNumber: true,
            vendorId: true,
            status: true,
            payableAmount: true,
            paidAmount: true,
            projectId: true,
          },
        });
        const held = await heldByBill(tx, ctx.organizationId, billIds);
        const allocations = input.allocations.map((a, i) => {
          const bill = bills.find((b) => b.id === a.billId);
          if (!bill || bill.vendorId !== vendor.id) {
            throw invalidField(`allocations[${i}].billId`, 'Choose a bill of this vendor');
          }
          if (!PAYABLE_BILL_STATUSES.includes(bill.status)) {
            throw invalidField(
              `allocations[${i}].billId`,
              `${bill.billNumber} is not open for payment`,
            );
          }
          const outstanding = bill.payableAmount
            .sub(bill.paidAmount)
            .sub(held.get(bill.id) ?? ZERO);
          const amount = D(a.amount);
          if (amount.gt(outstanding)) {
            throw invalidField(
              `allocations[${i}].amount`,
              outstanding.lte(0)
                ? `${bill.billNumber} has nothing left to pay`
                : `At most ${outstanding.toFixed(2)} is left to pay on ${bill.billNumber}`,
            );
          }
          return { bill, amount };
        });
        const amount = allocations.reduce((s, a) => s.add(a.amount), ZERO);
        const projects = new Set(allocations.map((a) => a.bill.projectId));
        const projectId = projects.size === 1 ? ([...projects][0] ?? null) : null;

        const id = uuidv7();
        const paymentNumber = formatSequence(
          'VPAY',
          await nextSequenceValue(tx, ctx.organizationId, 'vendor_payment'),
        );
        await tx.vendorPayment.create({
          data: {
            id,
            organizationId: ctx.organizationId,
            paymentNumber,
            idempotencyKey,
            status: 'PENDING_APPROVAL',
            vendorId: vendor.id,
            mode: input.mode,
            paidFromAccountId: input.paidFromAccountId,
            vendorBankAccountId: bankAccountId,
            amount,
            notes: input.notes ?? null,
            createdByMemberId: ctx.memberId,
          },
          select: { id: true },
        });
        await tx.vendorPaymentAllocation.createMany({
          data: allocations.map((a) => ({
            id: uuidv7(),
            organizationId: ctx.organizationId,
            paymentId: id,
            billId: a.bill.id,
            amount: a.amount,
          })),
        });
        await openApproval(tx, ctx, {
          entityType: 'VENDOR_PAYMENT',
          entityId: id,
          entityLabel: `${paymentNumber} · ${vendor.name}`,
          amount,
          projectId,
        });
        await writeAudit(tx, ctx, {
          action: 'vendor_payment.created',
          entityType: 'vendor_payment',
          entityId: id,
          entityLabel: `${paymentNumber} · ${vendor.name}`,
          after: {
            vendor: vendorLabel(vendor),
            amount: amount.toFixed(2),
            mode: input.mode,
            bills: allocations.map((a) => `${a.bill.billNumber}: ${a.amount.toFixed(2)}`),
          },
        });
        return {
          payment: await paymentDetail(tx, ctx, await loadPayment(tx, ctx, id)),
          created: true,
        };
      });
    },

    /** The person who prepared it withdraws a payment still waiting for approval. */
    async withdraw(
      ctx: TenantContext,
      id: string,
      input: PayablesVersionInput,
    ): Promise<VendorPaymentDetailDto> {
      return withTenant(prisma, ctx, async (tx) => {
        await loadPayment(tx, ctx, id);
        await cancelApproval(tx, ctx, 'VENDOR_PAYMENT', id); // approval request first
        const row = await lockPending(tx, ctx, id);
        if (row.createdByMemberId !== ctx.memberId) {
          throw forbidden('Only the person who prepared this payment can withdraw it.');
        }
        if (row.version !== input.version) throw versionConflict();
        await tx.vendorPayment.updateMany({
          where: { organizationId: ctx.organizationId, id: row.id },
          data: {
            status: 'CANCELLED',
            statusReason: 'Withdrawn before approval',
            version: { increment: 1 },
          },
        });
        await writeAudit(tx, ctx, {
          action: 'vendor_payment.withdrawn',
          entityType: 'vendor_payment',
          entityId: row.id,
          entityLabel: label(row),
        });
        return paymentDetail(tx, ctx, await loadPayment(tx, ctx, id));
      });
    },

    /** Drop an approved payment that will not be made (the bills are free again). */
    async cancel(
      ctx: TenantContext,
      id: string,
      input: PayablesReasonInput,
    ): Promise<VendorPaymentDetailDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const row = await lockPayment(tx, ctx, id);
        if (row.status !== 'APPROVED') {
          throw invalidState('Only an approved payment not yet made can be cancelled.');
        }
        if (row.version !== input.version) throw versionConflict();
        await tx.vendorPayment.updateMany({
          where: { organizationId: ctx.organizationId, id: row.id },
          data: { status: 'CANCELLED', statusReason: input.reason, version: { increment: 1 } },
        });
        await writeAudit(tx, ctx, {
          action: 'vendor_payment.cancelled',
          entityType: 'vendor_payment',
          entityId: row.id,
          entityLabel: label(row),
          after: { reason: input.reason },
        });
        return paymentDetail(tx, ctx, await loadPayment(tx, ctx, id));
      });
    },

    /**
     * The money went: posts Dr payable to the vendor, Cr the bank/cash account, and pays the
     * bills. Bank transfers need the same ACTIVE vendor account as when it was prepared.
     * Lock order: the payment, then its bills (id order).
     */
    async markPaid(
      ctx: TenantContext,
      id: string,
      input: VendorPaymentPaidInput,
    ): Promise<VendorPaymentDetailDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const row = await lockPayment(tx, ctx, id);
        if (row.status !== 'APPROVED') {
          throw invalidState('Only an approved payment can be marked as paid.');
        }
        if (row.version !== input.version) throw versionConflict();
        const today = await orgToday(tx, ctx.organizationId);
        if (input.paymentDate > today) throw invalidField('paymentDate', 'Cannot be in the future');
        if (row.mode !== 'CASH' && !input.referenceNumber) {
          throw invalidField(
            'referenceNumber',
            row.mode === 'CHEQUE' ? 'Enter the cheque number' : 'Enter the bank reference (UTR)',
          );
        }
        if (row.vendorBankAccountId && row.bankAccount?.status !== 'ACTIVE') {
          throw invalidState(
            'The vendor’s bank account changed after this payment was prepared. Cancel it and prepare a new one.',
          );
        }
        const paidFrom = await tx.account.findFirst({
          where: { organizationId: ctx.organizationId, id: row.paidFromAccountId },
          select: { isActive: true },
        });
        if (!paidFrom?.isActive) {
          throw invalidState('The account it is paid from is no longer active.');
        }
        const accounts = await systemAccounts(tx, ctx.organizationId);
        const narration = `${row.paymentNumber} paid to ${vendorLabel(row.vendor)}`;
        const journalEntryId = await postEntry(tx, ctx, {
          entryDate: input.paymentDate,
          narration: input.referenceNumber
            ? `${narration} (ref ${input.referenceNumber})`
            : narration,
          sourceType: 'VENDOR_PAYMENT',
          sourceId: row.id,
          lines: [
            { accountId: accounts.VENDOR_PAYABLE, debit: row.amount, description: row.vendor.name },
            {
              accountId: row.paidFromAccountId,
              credit: row.amount,
              description: row.paymentNumber,
            },
          ],
        });
        await applyToBills(tx, ctx, row, 1);
        await tx.vendorPayment.updateMany({
          where: { organizationId: ctx.organizationId, id: row.id },
          data: {
            status: 'PAID',
            paymentDate: dateOnly(input.paymentDate),
            referenceNumber: input.referenceNumber ?? null,
            journalEntryId,
            paidByMemberId: ctx.memberId,
            paidAt: new Date(),
            version: { increment: 1 },
          },
        });
        await writeAudit(tx, ctx, {
          action: 'vendor_payment.paid',
          entityType: 'vendor_payment',
          entityId: row.id,
          entityLabel: label(row),
          after: {
            amount: row.amount.toFixed(2),
            paymentDate: input.paymentDate,
            reference: input.referenceNumber ?? null,
          },
        });
        return paymentDetail(tx, ctx, await loadPayment(tx, ctx, id));
      });
    },

    /**
     * A paid payment did not reach the vendor (bounced cheque, failed transfer): reversing
     * entry, the bills are owed again. Four-eyes: not by the person who marked it paid.
     */
    async reverse(
      ctx: TenantContext,
      id: string,
      input: PayablesReasonInput,
    ): Promise<VendorPaymentDetailDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const row = await lockPayment(tx, ctx, id);
        if (row.status !== 'PAID') throw invalidState('Only a paid payment can be reversed.');
        if (row.paidByMemberId === ctx.memberId) {
          throw forbidden('Someone other than the person who marked it paid must reverse it.');
        }
        if (row.version !== input.version) throw versionConflict();
        if (!row.journalEntryId) throw invalidState('This payment has no ledger entry.');
        const today = await orgToday(tx, ctx.organizationId);
        const reversalJournalEntryId = await reverseEntry(tx, ctx, row.journalEntryId, {
          entryDate: today,
          narration: `${row.paymentNumber} reversed: ${input.reason}`,
          sourceType: 'VENDOR_PAYMENT_REVERSAL',
          sourceId: row.id,
        });
        await applyToBills(tx, ctx, row, -1);
        await tx.vendorPayment.updateMany({
          where: { organizationId: ctx.organizationId, id: row.id },
          data: {
            status: 'REVERSED',
            statusReason: input.reason,
            reversalJournalEntryId,
            reversedByMemberId: ctx.memberId,
            version: { increment: 1 },
          },
        });
        await writeAudit(tx, ctx, {
          action: 'vendor_payment.reversed',
          entityType: 'vendor_payment',
          entityId: row.id,
          entityLabel: label(row),
          after: { reason: input.reason, amount: row.amount.toFixed(2) },
        });
        return paymentDetail(tx, ctx, await loadPayment(tx, ctx, id));
      });
    },
  };
}

export type VendorPaymentsService = ReturnType<typeof createVendorPaymentsService>;
