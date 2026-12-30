import type { InventoryItemListQuery, StockDocumentListQuery } from '@buildora/shared';
import type { Prisma } from '../../database/prisma.js';
import type { TenantTx } from '../../database/tenant.js';
import { memberRefSelect } from '../customers/customers.repository.js';

/**
 * Materials inventory queries (Phase 7.2). Every function runs inside the caller's
 * `withTenant` transaction; the organization id is repeated in every filter even though
 * RLS already restricts rows (defence in depth).
 */

export const itemSelect = {
  id: true,
  itemCode: true,
  name: true,
  category: true,
  unit: true,
  reorderLevel: true,
  description: true,
  archivedAt: true,
  version: true,
  createdAt: true,
  createdBy: { select: memberRefSelect },
} as const satisfies Prisma.InventoryItemSelect;
export type ItemRow = Prisma.InventoryItemGetPayload<{ select: typeof itemSelect }>;

export const warehouseSelect = {
  id: true,
  code: true,
  name: true,
  projectId: true,
  address: true,
  archivedAt: true,
  version: true,
  createdAt: true,
  project: { select: { id: true, name: true } },
} as const satisfies Prisma.WarehouseSelect;
export type WarehouseRow = Prisma.WarehouseGetPayload<{ select: typeof warehouseSelect }>;

const warehouseRef = { select: { id: true, code: true, name: true } } as const;
const itemRef = { select: { id: true, itemCode: true, name: true, unit: true } } as const;

export const documentSelect = {
  id: true,
  documentNumber: true,
  type: true,
  status: true,
  documentDate: true,
  warehouseId: true,
  toWarehouseId: true,
  projectId: true,
  reason: true,
  notes: true,
  totalValue: true,
  requestedByMemberId: true,
  decidedAt: true,
  rejectionReason: true,
  deliveryNote: true,
  postedAt: true,
  version: true,
  createdAt: true,
  warehouse: warehouseRef,
  toWarehouse: warehouseRef,
  project: { select: { id: true, name: true } },
  requestedBy: { select: memberRefSelect },
  decidedBy: { select: memberRefSelect },
  purchaseOrder: {
    select: { id: true, poNumber: true, vendor: { select: { id: true, name: true } } },
  },
  _count: { select: { lines: true } },
} as const satisfies Prisma.StockDocumentSelect;
export type DocumentRow = Prisma.StockDocumentGetPayload<{ select: typeof documentSelect }>;

export const lineSelect = {
  id: true,
  lineNo: true,
  itemId: true,
  quantity: true,
  direction: true,
  unitCost: true,
  value: true,
  rejectedQuantity: true,
  item: itemRef,
} as const satisfies Prisma.StockDocumentLineSelect;
export type LineRow = Prisma.StockDocumentLineGetPayload<{ select: typeof lineSelect }>;

// ─── Items ──────────────────────────────────────────────────────────────────────

export function findItem(tx: TenantTx, organizationId: string, itemId: string) {
  return tx.inventoryItem.findFirst({ where: { id: itemId, organizationId }, select: itemSelect });
}

export function findItems(tx: TenantTx, organizationId: string, itemIds: string[]) {
  return tx.inventoryItem.findMany({
    where: { organizationId, id: { in: itemIds } },
    select: itemSelect,
  });
}

/** Active items whose total stock is at or below their reorder level. */
export async function lowStockItemIds(tx: TenantTx, organizationId: string): Promise<string[]> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT i.id
      FROM inventory_items i
      LEFT JOIN stock_balances b ON b.organization_id = i.organization_id AND b.item_id = i.id
     WHERE i.organization_id = ${organizationId}::uuid
       AND i.reorder_level IS NOT NULL
       AND i.archived_at IS NULL
     GROUP BY i.id, i.reorder_level
    HAVING COALESCE(SUM(b.quantity), 0) <= i.reorder_level`;
  return rows.map((r) => r.id);
}

export function listItems(
  tx: TenantTx,
  organizationId: string,
  query: InventoryItemListQuery,
  onlyIds: string[] | null,
) {
  const and: Prisma.InventoryItemWhereInput[] = [{ organizationId }];
  if (!query.includeArchived) and.push({ archivedAt: null });
  if (query.cursor) and.push({ id: { lt: query.cursor } });
  if (onlyIds) and.push({ id: { in: onlyIds } });
  if (query.q) {
    const q = query.q;
    and.push({
      OR: [
        { name: { contains: q, mode: 'insensitive' } },
        { itemCode: { contains: q, mode: 'insensitive' } },
        { category: { contains: q, mode: 'insensitive' } },
      ],
    });
  }
  return tx.inventoryItem.findMany({
    where: { AND: and },
    select: itemSelect,
    orderBy: { id: 'desc' },
    take: query.pageSize + 1,
  });
}

/** Total quantity and value per item across all warehouses. */
export async function itemTotals(tx: TenantTx, organizationId: string, itemIds: string[]) {
  const rows = await tx.stockBalance.groupBy({
    by: ['itemId'],
    where: { organizationId, itemId: { in: itemIds } },
    _sum: { quantity: true, value: true },
  });
  return new Map(rows.map((r) => [r.itemId, r._sum]));
}

/** Has stock ever moved for this item, or is a movement waiting? (fixes its unit) */
export async function itemHasMovements(tx: TenantTx, organizationId: string, itemId: string) {
  const line = await tx.stockDocumentLine.findFirst({
    where: { organizationId, itemId, document: { status: { in: ['POSTED', 'PENDING_APPROVAL'] } } },
    select: { id: true },
  });
  return line !== null;
}

// ─── Warehouses ─────────────────────────────────────────────────────────────────

export function findWarehouse(tx: TenantTx, organizationId: string, warehouseId: string) {
  return tx.warehouse.findFirst({
    where: { id: warehouseId, organizationId },
    select: warehouseSelect,
  });
}

export function findWarehouses(tx: TenantTx, organizationId: string, ids: string[]) {
  return tx.warehouse.findMany({
    where: { organizationId, id: { in: ids } },
    select: warehouseSelect,
  });
}

export function listWarehouses(tx: TenantTx, organizationId: string, includeArchived: boolean) {
  return tx.warehouse.findMany({
    where: { organizationId, ...(includeArchived ? {} : { archivedAt: null }) },
    select: warehouseSelect,
    orderBy: [{ archivedAt: { sort: 'desc', nulls: 'first' } }, { code: 'asc' }],
  });
}

export async function warehouseValues(tx: TenantTx, organizationId: string, ids: string[]) {
  const rows = await tx.stockBalance.groupBy({
    by: ['warehouseId'],
    where: { organizationId, warehouseId: { in: ids } },
    _sum: { quantity: true, value: true },
  });
  return new Map(rows.map((r) => [r.warehouseId, r._sum]));
}

// ─── Documents ──────────────────────────────────────────────────────────────────

export function findDocument(tx: TenantTx, organizationId: string, documentId: string) {
  return tx.stockDocument.findFirst({
    where: { id: documentId, organizationId },
    select: documentSelect,
  });
}

/** Row lock on a document (decisions and withdrawals). */
export async function lockDocumentRow(tx: TenantTx, organizationId: string, documentId: string) {
  await tx.$queryRaw`SELECT id FROM stock_documents
                      WHERE organization_id = ${organizationId}::uuid AND id = ${documentId}::uuid
                      FOR UPDATE`;
}

export function listDocuments(tx: TenantTx, organizationId: string, query: StockDocumentListQuery) {
  const and: Prisma.StockDocumentWhereInput[] = [{ organizationId }];
  if (query.type) and.push({ type: query.type });
  if (query.status) and.push({ status: query.status });
  if (query.projectId) and.push({ projectId: query.projectId });
  if (query.warehouseId) {
    and.push({
      OR: [{ warehouseId: query.warehouseId }, { toWarehouseId: query.warehouseId }],
    });
  }
  if (query.cursor) and.push({ id: { lt: query.cursor } });
  return tx.stockDocument.findMany({
    where: { AND: and },
    select: documentSelect,
    orderBy: { id: 'desc' },
    take: query.pageSize + 1,
  });
}

export function listLines(tx: TenantTx, organizationId: string, documentId: string) {
  return tx.stockDocumentLine.findMany({
    where: { organizationId, documentId },
    select: lineSelect,
    orderBy: { lineNo: 'asc' },
  });
}

/** Ledger rows of a document, for the posted value of each line. */
export function listDocumentTransactions(tx: TenantTx, organizationId: string, documentId: string) {
  return tx.stockTransaction.findMany({
    where: { organizationId, documentId },
    select: { lineId: true, warehouseId: true, unitCost: true, value: true },
  });
}

/** Is any adjustment waiting in this warehouse, or for this item? (blocks archiving) */
export async function hasPendingAdjustment(
  tx: TenantTx,
  organizationId: string,
  where: { warehouseId: string } | { itemId: string },
) {
  const doc = await tx.stockDocument.findFirst({
    where: {
      organizationId,
      status: 'PENDING_APPROVAL',
      ...('warehouseId' in where
        ? { warehouseId: where.warehouseId }
        : { lines: { some: { itemId: where.itemId } } }),
    },
    select: { id: true },
  });
  return doc !== null;
}

// ─── Reports ────────────────────────────────────────────────────────────────────

/** Most balance rows one request returns (stock report). */
export const MAX_BALANCE_ROWS = 1000;

export function listBalances(
  tx: TenantTx,
  organizationId: string,
  filter: { warehouseId?: string; q?: string; includeEmpty: boolean },
) {
  const where: Prisma.StockBalanceWhereInput = {
    organizationId,
    ...(filter.warehouseId ? { warehouseId: filter.warehouseId } : {}),
    ...(filter.includeEmpty ? {} : { quantity: { gt: 0 } }),
    ...(filter.q
      ? {
          item: {
            OR: [
              { name: { contains: filter.q, mode: 'insensitive' } },
              { itemCode: { contains: filter.q, mode: 'insensitive' } },
              { category: { contains: filter.q, mode: 'insensitive' } },
            ],
          },
        }
      : {}),
  };
  return tx.stockBalance.findMany({
    where,
    select: {
      quantity: true,
      value: true,
      warehouse: warehouseRef,
      item: { select: { id: true, itemCode: true, name: true, unit: true, category: true } },
    },
    orderBy: [{ item: { name: 'asc' } }, { warehouse: { code: 'asc' } }],
    take: MAX_BALANCE_ROWS,
  });
}
export type BalanceRow = Awaited<ReturnType<typeof listBalances>>[number];

export function listLedger(
  tx: TenantTx,
  organizationId: string,
  query: { itemId: string; warehouseId?: string; cursor?: string; pageSize: number },
) {
  return tx.stockTransaction.findMany({
    where: {
      organizationId,
      itemId: query.itemId,
      ...(query.warehouseId ? { warehouseId: query.warehouseId } : {}),
      ...(query.cursor ? { id: { lt: query.cursor } } : {}),
    },
    select: {
      id: true,
      type: true,
      quantity: true,
      unitCost: true,
      value: true,
      balanceAfter: true,
      createdAt: true,
      warehouse: warehouseRef,
      document: { select: { id: true, documentNumber: true, type: true } },
      project: { select: { id: true, name: true } },
    },
    orderBy: { id: 'desc' },
    take: query.pageSize + 1,
  });
}
export type LedgerRow = Awaited<ReturnType<typeof listLedger>>[number];

/** Issued and returned quantity/value per item for one project. */
export function projectMovements(tx: TenantTx, organizationId: string, projectId: string) {
  return tx.stockTransaction.groupBy({
    by: ['itemId', 'type'],
    where: { organizationId, projectId, type: { in: ['ISSUE', 'RETURN'] } },
    _sum: { quantity: true, value: true },
  });
}
