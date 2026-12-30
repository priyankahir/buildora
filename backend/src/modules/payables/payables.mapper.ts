import type {
  ExpenseCategory,
  ExpenseClaimDto,
  ExpenseClaimLineDto,
  GstRate,
  JournalRefDto,
  StockUnit,
  TdsSection,
  VendorBillDto,
  VendorBillLineDto,
  VendorPaymentDto,
} from '@buildora/shared';
import { Prisma } from '../../database/prisma.js';
import { toMemberRef } from '../customers/customers.mapper.js';
import type { BillLineRow, BillRow, ClaimRow, PaymentRow } from './payables.repository.js';

type Dec = Prisma.Decimal;
const ZERO = new Prisma.Decimal(0);
const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const amount = (d: Dec) => d.toFixed(2);
const gst = (d: Dec) => d.toFixed(0) as GstRate;

/** Rupees to paise, half up (money math is exact decimal, never float). */
export const money = (v: Dec) => v.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

/** TDS on the taxable value (GST is not part of it), half up to paise. */
export const tdsOn = (taxableValue: Dec, rate: Dec) => money(taxableValue.mul(rate).div(100));

export const journalRef = (
  j: { id: string; entryNumber: string | null } | null,
): JournalRefDto | null => (j ? { id: j.id, entryNumber: j.entryNumber } : null);

export function toBillDto(row: BillRow, held: Dec = ZERO): VendorBillDto {
  const open = ['POSTED', 'PARTIALLY_PAID'].includes(row.status);
  const outstanding = open ? row.payableAmount.sub(row.paidAmount).sub(held) : ZERO;
  return {
    id: row.id,
    billNumber: row.billNumber,
    kind: row.kind,
    status: row.status,
    vendor: row.vendor,
    supplierInvoiceNumber: row.supplierInvoiceNumber,
    invoiceDate: day(row.invoiceDate) ?? '',
    dueDate: day(row.dueDate),
    purchaseOrder: row.purchaseOrder,
    project: row.project,
    taxableValue: amount(row.taxableValue),
    gstAmount: amount(row.gstAmount),
    total: amount(row.total),
    tdsSection: row.tdsSection as TdsSection | null,
    tdsRate: row.tdsRate.toFixed(2),
    tdsAmount: amount(row.tdsAmount),
    payableAmount: amount(row.payableAmount),
    paidAmount: amount(row.paidAmount),
    outstandingAmount: amount(outstanding.gt(0) ? outstanding : ZERO),
    createdBy: toMemberRef(row.createdBy),
    createdAt: row.createdAt.toISOString(),
    version: row.version,
  };
}

export function toBillLineDto(l: BillLineRow): VendorBillLineDto {
  return {
    id: l.id,
    lineNo: l.lineNo,
    orderLineId: l.orderLineId,
    item: l.item ? { ...l.item, unit: l.item.unit as StockUnit } : null,
    description: l.description,
    account: l.account,
    quantity: l.quantity ? l.quantity.toFixed(3) : null,
    rate: l.rate ? l.rate.toFixed(4) : null,
    orderRate: l.orderLine ? l.orderLine.rate.toFixed(4) : null,
    orderGstRate: l.orderLine ? gst(l.orderLine.gstRate) : null,
    gstRate: gst(l.gstRate),
    taxableValue: amount(l.taxableValue),
    gstAmount: amount(l.gstAmount),
  };
}

export function toPaymentDto(row: PaymentRow): VendorPaymentDto {
  return {
    id: row.id,
    paymentNumber: row.paymentNumber,
    status: row.status,
    vendor: row.vendor,
    mode: row.mode,
    paidFrom: row.paidFrom,
    bankAccount: row.bankAccount
      ? {
          bankName: row.bankAccount.bankName,
          ifsc: row.bankAccount.ifsc,
          accountLast4: row.bankAccount.accountLast4,
        }
      : null,
    amount: amount(row.amount),
    paymentDate: day(row.paymentDate),
    referenceNumber: row.referenceNumber,
    createdBy: toMemberRef(row.createdBy),
    createdAt: row.createdAt.toISOString(),
    version: row.version,
  };
}

export function toClaimDto(row: ClaimRow): ExpenseClaimDto {
  return {
    id: row.id,
    claimNumber: row.claimNumber,
    status: row.status,
    title: row.title,
    project: row.project,
    claimant: toMemberRef(row.claimant),
    total: amount(row.total),
    createdAt: row.createdAt.toISOString(),
    version: row.version,
  };
}

export function toClaimLineDto(l: {
  id: string;
  lineNo: number;
  expenseDate: Date;
  category: string;
  description: string;
  amount: Dec;
}): ExpenseClaimLineDto {
  return {
    id: l.id,
    lineNo: l.lineNo,
    expenseDate: day(l.expenseDate) ?? '',
    category: l.category as ExpenseCategory,
    description: l.description,
    amount: amount(l.amount),
  };
}
