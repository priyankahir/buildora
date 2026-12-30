import { OPEN_ORDER_STATUSES } from '@buildora/shared';
import { Prisma } from '../../database/prisma.js';
import type { TenantTx } from '../../database/tenant.js';
import { memberRefSelect } from '../customers/customers.repository.js';

const D = (v: string | number | Prisma.Decimal) => new Prisma.Decimal(v);

export const itemRefSelect = {
  id: true,
  itemCode: true,
  name: true,
  unit: true,
} as const satisfies Prisma.InventoryItemSelect;

const placeSelect = {
  warehouse: { select: { id: true, code: true, name: true } },
  project: { select: { id: true, name: true } },
} as const;

export const requestSelect = {
  id: true,
  requestNumber: true,
  status: true,
  warehouseId: true,
  projectId: true,
  neededBy: true,
  notes: true,
  estimatedAmount: true,
  requestedByMemberId: true,
  decidedAt: true,
  rejectionReason: true,
  closedReason: true,
  version: true,
  createdAt: true,
  ...placeSelect,
  requestedBy: { select: memberRefSelect },
  _count: { select: { lines: true } },
} as const satisfies Prisma.PurchaseRequestSelect;
export type RequestRow = Prisma.PurchaseRequestGetPayload<{ select: typeof requestSelect }>;

export const requestLineSelect = {
  id: true,
  lineNo: true,
  itemId: true,
  quantity: true,
  estimatedRate: true,
  item: { select: itemRefSelect },
} as const satisfies Prisma.PurchaseRequestLineSelect;
export type RequestLineRow = Prisma.PurchaseRequestLineGetPayload<{
  select: typeof requestLineSelect;
}>;

export const quotationSelect = {
  id: true,
  quotationNumber: true,
  requestId: true,
  status: true,
  vendorId: true,
  vendorReference: true,
  quotationDate: true,
  validUntil: true,
  deliveryDays: true,
  notes: true,
  taxableValue: true,
  gstAmount: true,
  total: true,
  version: true,
  createdAt: true,
  vendor: { select: { id: true, vendorCode: true, name: true } },
  createdBy: { select: memberRefSelect },
  lines: {
    orderBy: { item: { name: 'asc' } },
    select: {
      id: true,
      requestLineId: true,
      quantity: true,
      rate: true,
      gstRate: true,
      taxableValue: true,
      gstAmount: true,
      item: { select: itemRefSelect },
    },
  },
} as const satisfies Prisma.VendorQuotationSelect;
export type QuotationRow = Prisma.VendorQuotationGetPayload<{ select: typeof quotationSelect }>;

export const orderSelect = {
  id: true,
  poNumber: true,
  status: true,
  vendorId: true,
  requestId: true,
  quotationId: true,
  warehouseId: true,
  projectId: true,
  orderDate: true,
  expectedDate: true,
  paymentTerms: true,
  notes: true,
  taxableValue: true,
  gstAmount: true,
  total: true,
  issuedAt: true,
  createdByMemberId: true,
  decidedAt: true,
  rejectionReason: true,
  closedReason: true,
  version: true,
  createdAt: true,
  ...placeSelect,
  vendor: { select: { id: true, vendorCode: true, name: true } },
  request: { select: { id: true, requestNumber: true } },
  quotation: { select: { id: true, quotationNumber: true } },
  createdBy: { select: memberRefSelect },
} as const satisfies Prisma.PurchaseOrderSelect;
export type OrderRow = Prisma.PurchaseOrderGetPayload<{ select: typeof orderSelect }>;

export const orderLineSelect = {
  id: true,
  lineNo: true,
  requestLineId: true,
  itemId: true,
  quantity: true,
  rate: true,
  gstRate: true,
  taxableValue: true,
  gstAmount: true,
  item: { select: itemRefSelect },
} as const satisfies Prisma.PurchaseOrderLineSelect;
export type OrderLineRow = Prisma.PurchaseOrderLineGetPayload<{ select: typeof orderLineSelect }>;

/** Row lock (FOR UPDATE) on one purchasing header. Table names are fixed here. */
export async function lockRow(
  tx: TenantTx,
  table: 'purchase_requests' | 'vendor_quotations' | 'purchase_orders',
  organizationId: string,
  id: string,
): Promise<void> {
  const sql = {
    purchase_requests: Prisma.sql`SELECT id FROM purchase_requests WHERE organization_id = ${organizationId}::uuid AND id = ${id}::uuid FOR UPDATE`,
    vendor_quotations: Prisma.sql`SELECT id FROM vendor_quotations WHERE organization_id = ${organizationId}::uuid AND id = ${id}::uuid FOR UPDATE`,
    purchase_orders: Prisma.sql`SELECT id FROM purchase_orders WHERE organization_id = ${organizationId}::uuid AND id = ${id}::uuid FOR UPDATE`,
  }[table];
  await tx.$queryRaw(sql);
}

export function findRequest(tx: TenantTx, organizationId: string, id: string) {
  return tx.purchaseRequest.findFirst({ where: { organizationId, id }, select: requestSelect });
}

export function listRequestLines(tx: TenantTx, organizationId: string, requestId: string) {
  return tx.purchaseRequestLine.findMany({
    where: { organizationId, requestId },
    orderBy: { lineNo: 'asc' },
    select: requestLineSelect,
  });
}

export function findOrder(tx: TenantTx, organizationId: string, id: string) {
  return tx.purchaseOrder.findFirst({ where: { organizationId, id }, select: orderSelect });
}

export function listOrderLines(tx: TenantTx, organizationId: string, orderId: string) {
  return tx.purchaseOrderLine.findMany({
    where: { organizationId, orderId },
    orderBy: { lineNo: 'asc' },
    select: orderLineSelect,
  });
}

/** Accepted and rejected quantities received so far, per purchase order line. */
export async function receivedByOrderLine(
  tx: TenantTx,
  organizationId: string,
  orderLineIds: string[],
): Promise<Map<string, { accepted: Prisma.Decimal; rejected: Prisma.Decimal }>> {
  const result = new Map<string, { accepted: Prisma.Decimal; rejected: Prisma.Decimal }>();
  if (orderLineIds.length === 0) return result;
  const rows = await tx.stockDocumentLine.groupBy({
    by: ['purchaseOrderLineId'],
    where: {
      organizationId,
      purchaseOrderLineId: { in: orderLineIds },
      document: { type: 'RECEIPT', status: 'POSTED' },
    },
    _sum: { quantity: true, rejectedQuantity: true },
  });
  for (const r of rows) {
    if (!r.purchaseOrderLineId) continue;
    result.set(r.purchaseOrderLineId, {
      accepted: r._sum.quantity ?? D(0),
      rejected: r._sum.rejectedQuantity ?? D(0),
    });
  }
  return result;
}

/**
 * Per request line: how much is on order and how much arrived. Open orders count their
 * full quantity; a closed order counts only what it received; rejected or cancelled
 * orders count nothing.
 */
export async function orderedByRequestLine(
  tx: TenantTx,
  organizationId: string,
  requestId: string,
): Promise<Map<string, { ordered: Prisma.Decimal; received: Prisma.Decimal }>> {
  const lines = await tx.purchaseOrderLine.findMany({
    where: { organizationId, order: { requestId } },
    select: { id: true, requestLineId: true, quantity: true, order: { select: { status: true } } },
  });
  const received = await receivedByOrderLine(
    tx,
    organizationId,
    lines.map((l) => l.id),
  );
  const result = new Map<string, { ordered: Prisma.Decimal; received: Prisma.Decimal }>();
  for (const l of lines) {
    const got = received.get(l.id)?.accepted ?? D(0);
    const status = l.order.status;
    const ordered = OPEN_ORDER_STATUSES.includes(status)
      ? l.quantity
      : status === 'CLOSED'
        ? got
        : D(0);
    const prev = result.get(l.requestLineId) ?? { ordered: D(0), received: D(0) };
    result.set(l.requestLineId, {
      ordered: prev.ordered.add(ordered),
      received: prev.received.add(got),
    });
  }
  return result;
}
