import type {
  AdjustmentReason,
  InventoryItemDto,
  StockBalanceDto,
  StockDocumentDetailDto,
  StockDocumentDto,
  StockLedgerEntryDto,
  StockUnit,
  WarehouseDto,
} from '@buildora/shared';
import { Prisma } from '../../database/prisma.js';
import { toMemberRef } from '../customers/customers.mapper.js';
import type {
  BalanceRow,
  DocumentRow,
  ItemRow,
  LedgerRow,
  LineRow,
  WarehouseRow,
} from './stock.repository.js';

type Dec = Prisma.Decimal;
const ZERO = new Prisma.Decimal(0);

/** Quantities keep 3 decimals, rates 4 and money 2 (fixed, so lists line up). */
export const qty = (v: Dec | null | undefined) => (v ?? ZERO).toFixed(3);
export const money = (v: Dec | null | undefined) => (v ?? ZERO).toFixed(2);
export const rate = (v: Dec) => v.toFixed(4);
const day = (d: Date) => d.toISOString().slice(0, 10);

export function toItemDto(
  row: ItemRow,
  totals: { quantity: Dec | null; value: Dec | null } | undefined,
): InventoryItemDto {
  const total = totals?.quantity ?? ZERO;
  return {
    id: row.id,
    itemCode: row.itemCode,
    name: row.name,
    category: row.category,
    unit: row.unit as StockUnit,
    reorderLevel: row.reorderLevel ? qty(row.reorderLevel) : null,
    description: row.description,
    totalQuantity: qty(total),
    totalValue: money(totals?.value),
    lowStock: row.archivedAt === null && row.reorderLevel !== null && total.lte(row.reorderLevel),
    archivedAt: row.archivedAt?.toISOString() ?? null,
    createdBy: toMemberRef(row.createdBy),
    version: row.version,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toWarehouseDto(row: WarehouseRow, value: Dec | null | undefined): WarehouseDto {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    project: row.project,
    address: row.address,
    stockValue: money(value),
    archivedAt: row.archivedAt?.toISOString() ?? null,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toDocumentDto(row: DocumentRow): StockDocumentDto {
  return {
    id: row.id,
    documentNumber: row.documentNumber,
    type: row.type,
    status: row.status,
    documentDate: day(row.documentDate),
    warehouse: row.warehouse,
    toWarehouse: row.toWarehouse,
    project: row.project,
    reason: row.reason as AdjustmentReason | null,
    notes: row.notes,
    totalValue: row.totalValue ? money(row.totalValue) : null,
    lineCount: row._count.lines,
    requestedBy: toMemberRef(row.requestedBy),
    createdAt: row.createdAt.toISOString(),
    decidedBy: row.decidedBy ? toMemberRef(row.decidedBy) : null,
    decidedAt: row.decidedAt?.toISOString() ?? null,
    rejectionReason: row.rejectionReason,
    purchaseOrder: row.purchaseOrder,
    deliveryNote: row.deliveryNote,
    postedAt: row.postedAt?.toISOString() ?? null,
    version: row.version,
  };
}

/**
 * Lines with the value they moved. Lines are history (no updates), so for an adjustment
 * approved later the value comes from its ledger row in the source warehouse.
 */
export function toDocumentDetailDto(
  row: DocumentRow,
  lines: LineRow[],
  txns: { lineId: string; warehouseId: string; unitCost: Dec; value: Dec }[],
): Omit<StockDocumentDetailDto, 'approval'> {
  const posted = new Map(
    txns.filter((t) => t.warehouseId === row.warehouseId).map((t) => [t.lineId, t]),
  );
  return {
    ...toDocumentDto(row),
    lines: lines.map((l) => {
      const t = posted.get(l.id);
      const unitCost = l.unitCost ?? t?.unitCost ?? null;
      const value = l.value ?? (t ? t.value.abs() : null);
      return {
        id: l.id,
        lineNo: l.lineNo,
        item: { ...l.item, unit: l.item.unit as StockUnit },
        quantity: qty(l.quantity),
        direction: l.direction as 'IN' | 'OUT',
        unitCost: unitCost ? rate(unitCost) : null,
        value: value ? money(value) : null,
        rejectedQuantity: l.rejectedQuantity?.gt(0) ? qty(l.rejectedQuantity) : null,
      };
    }),
  };
}

export function toBalanceDto(row: BalanceRow): StockBalanceDto {
  return {
    warehouse: row.warehouse,
    item: { ...row.item, unit: row.item.unit as StockUnit },
    quantity: qty(row.quantity),
    value: money(row.value),
    averageCost: row.quantity.gt(0)
      ? rate(row.value.div(row.quantity).toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP))
      : null,
  };
}

export function toLedgerDto(row: LedgerRow): StockLedgerEntryDto {
  return {
    id: row.id,
    type: row.type,
    warehouse: row.warehouse,
    document: row.document,
    project: row.project,
    quantity: qty(row.quantity),
    unitCost: rate(row.unitCost),
    value: money(row.value),
    balanceAfter: qty(row.balanceAfter),
    createdAt: row.createdAt.toISOString(),
  };
}
