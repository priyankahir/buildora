import { OPEN_BILL_STATUSES } from '@buildora/shared';
import { Prisma } from '../../database/prisma.js';
import type { TenantTx } from '../../database/tenant.js';
import { memberRefSelect } from '../customers/customers.repository.js';

/** Row lock (FOR UPDATE) on one payables document, scoped to the organization. */
export async function lockRow(
  tx: TenantTx,
  table: 'vendor_bills' | 'vendor_payments' | 'expense_claims',
  organizationId: string,
  id: string,
): Promise<void> {
  const sql = {
    vendor_bills: Prisma.sql`SELECT id FROM vendor_bills WHERE organization_id = ${organizationId}::uuid AND id = ${id}::uuid FOR UPDATE`,
    vendor_payments: Prisma.sql`SELECT id FROM vendor_payments WHERE organization_id = ${organizationId}::uuid AND id = ${id}::uuid FOR UPDATE`,
    expense_claims: Prisma.sql`SELECT id FROM expense_claims WHERE organization_id = ${organizationId}::uuid AND id = ${id}::uuid FOR UPDATE`,
  }[table];
  await tx.$queryRaw(sql);
}

/** Lock several bills in id order (two payments touching the same bills wait, never deadlock). */
export async function lockBills(
  tx: TenantTx,
  organizationId: string,
  billIds: string[],
): Promise<void> {
  for (const id of [...new Set(billIds)].sort()) {
    await lockRow(tx, 'vendor_bills', organizationId, id);
  }
}

const vendorRef = { select: { id: true, vendorCode: true, name: true } } as const;
const journalRef = { select: { id: true, entryNumber: true } } as const;
const accountRef = { select: { id: true, code: true, name: true } } as const;

export const billSelect = {
  id: true,
  billNumber: true,
  kind: true,
  status: true,
  vendorId: true,
  vendor: vendorRef,
  supplierInvoiceNumber: true,
  invoiceDate: true,
  dueDate: true,
  purchaseOrderId: true,
  purchaseOrder: { select: { id: true, poNumber: true } },
  projectId: true,
  project: { select: { id: true, name: true } },
  taxableValue: true,
  gstAmount: true,
  total: true,
  tdsSection: true,
  tdsRate: true,
  tdsAmount: true,
  payableAmount: true,
  paidAmount: true,
  approvalReason: true,
  notes: true,
  journalEntryId: true,
  journalEntry: journalRef,
  cancellationJournal: journalRef,
  createdByMemberId: true,
  createdBy: { select: memberRefSelect },
  rejectionReason: true,
  cancelReason: true,
  version: true,
  createdAt: true,
} satisfies Prisma.VendorBillSelect;
export type BillRow = Prisma.VendorBillGetPayload<{ select: typeof billSelect }>;

export const billLineSelect = {
  id: true,
  lineNo: true,
  orderLineId: true,
  orderLine: { select: { rate: true, gstRate: true } },
  item: { select: { id: true, itemCode: true, name: true, unit: true } },
  description: true,
  account: accountRef,
  quantity: true,
  rate: true,
  gstRate: true,
  taxableValue: true,
  gstAmount: true,
} satisfies Prisma.VendorBillLineSelect;
export type BillLineRow = Prisma.VendorBillLineGetPayload<{ select: typeof billLineSelect }>;

export function findBill(tx: TenantTx, organizationId: string, id: string) {
  return tx.vendorBill.findFirst({ where: { organizationId, id }, select: billSelect });
}

export function listBillLines(tx: TenantTx, organizationId: string, billId: string) {
  return tx.vendorBillLine.findMany({
    where: { organizationId, billId },
    orderBy: { lineNo: 'asc' },
    select: billLineSelect,
  });
}

/**
 * Amount of each bill held by payments not yet paid (waiting for approval or approved).
 * Paid payments are already in `paid_amount`.
 */
export async function heldByBill(
  tx: TenantTx,
  organizationId: string,
  billIds: string[],
): Promise<Map<string, Prisma.Decimal>> {
  const result = new Map<string, Prisma.Decimal>();
  if (billIds.length === 0) return result;
  const rows = await tx.vendorPaymentAllocation.groupBy({
    by: ['billId'],
    where: {
      organizationId,
      billId: { in: billIds },
      payment: { status: { in: ['PENDING_APPROVAL', 'APPROVED'] } },
    },
    _sum: { amount: true },
  });
  for (const r of rows) result.set(r.billId, r._sum.amount ?? new Prisma.Decimal(0));
  return result;
}

/** Quantity of each purchase order line on bills that still count (not rejected/cancelled). */
export async function billedByOrderLine(
  tx: TenantTx,
  organizationId: string,
  orderLineIds: string[],
): Promise<Map<string, Prisma.Decimal>> {
  const result = new Map<string, Prisma.Decimal>();
  if (orderLineIds.length === 0) return result;
  const rows = await tx.vendorBillLine.groupBy({
    by: ['orderLineId'],
    where: {
      organizationId,
      orderLineId: { in: orderLineIds },
      bill: { status: { in: [...OPEN_BILL_STATUSES] } },
    },
    _sum: { quantity: true },
  });
  for (const r of rows) {
    if (r.orderLineId) result.set(r.orderLineId, r._sum.quantity ?? new Prisma.Decimal(0));
  }
  return result;
}

export const paymentSelect = {
  id: true,
  paymentNumber: true,
  idempotencyKey: true,
  status: true,
  vendorId: true,
  vendor: vendorRef,
  mode: true,
  paidFromAccountId: true,
  paidFrom: accountRef,
  vendorBankAccountId: true,
  bankAccount: { select: { bankName: true, ifsc: true, accountLast4: true, status: true } },
  amount: true,
  paymentDate: true,
  referenceNumber: true,
  notes: true,
  journalEntryId: true,
  journalEntry: journalRef,
  reversalJournal: journalRef,
  createdByMemberId: true,
  createdBy: { select: memberRefSelect },
  paidByMemberId: true,
  paidBy: { select: memberRefSelect },
  paidAt: true,
  reversedBy: { select: memberRefSelect },
  statusReason: true,
  version: true,
  createdAt: true,
  allocations: {
    orderBy: { id: 'asc' },
    select: {
      billId: true,
      amount: true,
      bill: { select: { id: true, billNumber: true, supplierInvoiceNumber: true } },
    },
  },
} satisfies Prisma.VendorPaymentSelect;
export type PaymentRow = Prisma.VendorPaymentGetPayload<{ select: typeof paymentSelect }>;

export function findPayment(tx: TenantTx, organizationId: string, id: string) {
  return tx.vendorPayment.findFirst({ where: { organizationId, id }, select: paymentSelect });
}

export const claimSelect = {
  id: true,
  claimNumber: true,
  status: true,
  title: true,
  projectId: true,
  project: { select: { id: true, name: true } },
  claimantMemberId: true,
  claimant: { select: memberRefSelect },
  total: true,
  notes: true,
  journalEntry: journalRef,
  rejectionReason: true,
  reimbursementDate: true,
  reimbursementMode: true,
  reimbursementReference: true,
  paidFrom: accountRef,
  reimbursedBy: { select: memberRefSelect },
  reimbursementJournal: journalRef,
  version: true,
  createdAt: true,
} satisfies Prisma.ExpenseClaimSelect;
export type ClaimRow = Prisma.ExpenseClaimGetPayload<{ select: typeof claimSelect }>;

export function findClaim(tx: TenantTx, organizationId: string, id: string) {
  return tx.expenseClaim.findFirst({ where: { organizationId, id }, select: claimSelect });
}

export function listClaimLines(tx: TenantTx, organizationId: string, claimId: string) {
  return tx.expenseClaimLine.findMany({
    where: { organizationId, claimId },
    orderBy: { lineNo: 'asc' },
    select: {
      id: true,
      lineNo: true,
      expenseDate: true,
      category: true,
      description: true,
      amount: true,
    },
  });
}
