import type {
  GstRate,
  ProcurementItemRef,
  StockUnit,
  PurchaseOrderDto,
  PurchaseOrderLineDto,
  PurchaseRequestDto,
  PurchaseRequestLineDto,
  QuotationDto,
} from '@buildora/shared';
import { Prisma } from '../../database/prisma.js';
import { toMemberRef } from '../customers/customers.mapper.js';
import type {
  OrderLineRow,
  OrderRow,
  QuotationRow,
  RequestLineRow,
  RequestRow,
} from './procurement.repository.js';

type Dec = Prisma.Decimal;
const D = (v: string | number | Dec) => new Prisma.Decimal(v);
const ZERO = D(0);
const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const qty = (d: Dec) => d.toFixed(3);
const gst = (d: Dec) => d.toFixed(0) as GstRate;
const itemRef = (i: {
  id: string;
  itemCode: string;
  name: string;
  unit: string;
}): ProcurementItemRef => ({
  ...i,
  unit: i.unit as StockUnit,
});

/** Rupees to paise, half up (money math is exact decimal, never float). */
export const money = (v: Dec) => v.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

/** Taxable value and GST of one line: quantity × rate, then GST on the rounded value. */
export function lineAmounts(quantity: Dec, rate: Dec, gstRate: Dec) {
  const taxableValue = money(quantity.mul(rate));
  const gstAmount = money(taxableValue.mul(gstRate).div(100));
  return { taxableValue, gstAmount };
}

export function sumAmounts(lines: { taxableValue: Dec; gstAmount: Dec }[]) {
  const taxableValue = lines.reduce((s, l) => s.add(l.taxableValue), ZERO);
  const gstAmount = lines.reduce((s, l) => s.add(l.gstAmount), ZERO);
  return { taxableValue, gstAmount, total: taxableValue.add(gstAmount) };
}

export function toRequestDto(row: RequestRow): PurchaseRequestDto {
  return {
    id: row.id,
    requestNumber: row.requestNumber,
    status: row.status,
    warehouse: row.warehouse,
    project: row.project,
    neededBy: day(row.neededBy),
    notes: row.notes,
    estimatedAmount: row.estimatedAmount.toFixed(2),
    lineCount: row._count.lines,
    requestedBy: toMemberRef(row.requestedBy),
    createdAt: row.createdAt.toISOString(),
    decidedAt: row.decidedAt?.toISOString() ?? null,
    rejectionReason: row.rejectionReason,
    closedReason: row.closedReason,
    version: row.version,
  };
}

export function toRequestLineDto(
  row: RequestLineRow,
  progress: { ordered: Dec; received: Dec } | undefined,
): PurchaseRequestLineDto {
  return {
    id: row.id,
    lineNo: row.lineNo,
    item: itemRef(row.item),
    quantity: qty(row.quantity),
    estimatedRate: row.estimatedRate?.toFixed(4) ?? null,
    orderedQuantity: qty(progress?.ordered ?? ZERO),
    receivedQuantity: qty(progress?.received ?? ZERO),
  };
}

export function toQuotationDto(row: QuotationRow): QuotationDto {
  return {
    id: row.id,
    quotationNumber: row.quotationNumber,
    requestId: row.requestId,
    status: row.status,
    vendor: row.vendor,
    vendorReference: row.vendorReference,
    quotationDate: day(row.quotationDate) ?? '',
    validUntil: day(row.validUntil),
    deliveryDays: row.deliveryDays,
    notes: row.notes,
    taxableValue: row.taxableValue.toFixed(2),
    gstAmount: row.gstAmount.toFixed(2),
    total: row.total.toFixed(2),
    lines: row.lines.map((l) => ({
      id: l.id,
      requestLineId: l.requestLineId,
      item: itemRef(l.item),
      quantity: qty(l.quantity),
      rate: l.rate.toFixed(4),
      gstRate: gst(l.gstRate),
      taxableValue: l.taxableValue.toFixed(2),
      gstAmount: l.gstAmount.toFixed(2),
      total: l.taxableValue.add(l.gstAmount).toFixed(2),
    })),
    createdBy: toMemberRef(row.createdBy),
    createdAt: row.createdAt.toISOString(),
    version: row.version,
  };
}

export function toOrderDto(row: OrderRow): PurchaseOrderDto {
  return {
    id: row.id,
    poNumber: row.poNumber,
    status: row.status,
    vendor: row.vendor,
    request: row.request,
    quotation: row.quotation,
    warehouse: row.warehouse,
    project: row.project,
    orderDate: day(row.orderDate) ?? '',
    expectedDate: day(row.expectedDate),
    paymentTerms: row.paymentTerms,
    notes: row.notes,
    taxableValue: row.taxableValue.toFixed(2),
    gstAmount: row.gstAmount.toFixed(2),
    total: row.total.toFixed(2),
    issuedAt: row.issuedAt?.toISOString() ?? null,
    createdBy: toMemberRef(row.createdBy),
    createdAt: row.createdAt.toISOString(),
    decidedAt: row.decidedAt?.toISOString() ?? null,
    rejectionReason: row.rejectionReason,
    closedReason: row.closedReason,
    version: row.version,
  };
}

export function toOrderLineDto(
  row: OrderLineRow,
  received: { accepted: Dec; rejected: Dec } | undefined,
  billed: Dec = ZERO,
): PurchaseOrderLineDto {
  return {
    id: row.id,
    lineNo: row.lineNo,
    requestLineId: row.requestLineId,
    item: itemRef(row.item),
    quantity: qty(row.quantity),
    rate: row.rate.toFixed(4),
    gstRate: gst(row.gstRate),
    taxableValue: row.taxableValue.toFixed(2),
    gstAmount: row.gstAmount.toFixed(2),
    total: row.taxableValue.add(row.gstAmount).toFixed(2),
    receivedQuantity: qty(received?.accepted ?? ZERO),
    rejectedQuantity: qty(received?.rejected ?? ZERO),
    billedQuantity: qty(billed),
  };
}
