import {
  ErrorCode,
  type CursorPageMeta,
  type InventoryItemDto,
  type InventoryItemInput,
  type InventoryItemListQuery,
  type InventoryItemUpdateInput,
  type WarehouseDto,
  type WarehouseInput,
  type WarehouseUpdateInput,
} from '@buildora/shared';
import type { PrismaClient } from '../../database/prisma.js';
import { isUniqueViolation } from '../../database/errors.js';
import { withTenant, type TenantTx } from '../../database/tenant.js';
import { AppError } from '../../shared/errors/app-error.js';
import { uuidv7 } from '../../shared/ids.js';
import { toCursorPage } from '../../shared/pagination.js';
import type { TenantContext } from '../../types/context.js';
import { writeAudit } from '../audit/audit.writer.js';
import { invalidField } from '../bookings/booking-common.js';
import { versionConflict } from '../projects/projects.service.js';
import { formatSequence, nextSequenceValue } from '../sequences/document-sequence.js';
import { toItemDto, toWarehouseDto } from './stock.mapper.js';
import {
  findItem,
  findWarehouse,
  hasPendingAdjustment,
  itemHasMovements,
  itemTotals,
  listItems,
  listWarehouses,
  lowStockItemIds,
  warehouseValues,
  type ItemRow,
  type WarehouseRow,
} from './stock.repository.js';

export const ITEM_SEQUENCE_KEY = 'inventory_item';
export const ITEM_CODE_PREFIX = 'ITM';

const notFound = (what: string) => new AppError(ErrorCode.NOT_FOUND, `${what} not found.`);
const invalidState = (message: string) => new AppError(ErrorCode.INVALID_STATE, message);
const conflictOn = (field: string, message: string) =>
  new AppError(ErrorCode.CONFLICT, message, { details: [{ field, message }] });

const itemNameTaken = () => conflictOn('name', 'An active item already has this name');
const warehouseCodeTaken = () => conflictOn('code', 'Another warehouse already uses this code');
const isItemNameViolation = (err: unknown) =>
  err instanceof Error && err.message.includes('inventory_items_active_name_key');

export const itemLabel = (i: { itemCode: string; name: string }) => `${i.itemCode} · ${i.name}`;
export const warehouseLabel = (w: { code: string; name: string }) => `${w.code} · ${w.name}`;

const itemAudit = (r: {
  name: string;
  category: string | null;
  unit: string;
  reorderLevel: { toString(): string } | string | null;
  description: string | null;
}) => ({
  name: r.name,
  category: r.category,
  unit: r.unit,
  reorderLevel: r.reorderLevel === null ? null : String(r.reorderLevel),
  description: r.description,
});

const warehouseAudit = (r: {
  code: string;
  name: string;
  projectId: string | null;
  address: string | null;
}) => ({ code: r.code, name: r.name, projectId: r.projectId, address: r.address });

/** Only the fields that changed, or null when nothing did. */
function diff<T extends Record<string, string | null>>(before: T, after: T) {
  const b: Record<string, string | null> = {};
  const a: Record<string, string | null> = {};
  for (const key of Object.keys(after)) {
    if (before[key] !== after[key]) {
      b[key] = before[key] ?? null;
      a[key] = after[key] ?? null;
    }
  }
  return Object.keys(a).length ? { before: b, after: a } : null;
}

/** A project a store may belong to: in this organization and not archived. */
async function assertProjectUsable(tx: TenantTx, ctx: TenantContext, projectId: string | null) {
  if (!projectId) return;
  const project = await tx.project.findFirst({
    where: { id: projectId, organizationId: ctx.organizationId, archivedAt: null },
    select: { id: true },
  });
  if (!project) throw invalidField('projectId', 'Choose an active project');
}

async function loadItem(tx: TenantTx, ctx: TenantContext, itemId: string): Promise<ItemRow> {
  const row = await findItem(tx, ctx.organizationId, itemId);
  if (!row) throw notFound('Item');
  return row;
}

async function loadWarehouse(tx: TenantTx, ctx: TenantContext, id: string): Promise<WarehouseRow> {
  const row = await findWarehouse(tx, ctx.organizationId, id);
  if (!row) throw notFound('Warehouse');
  return row;
}

async function itemDto(tx: TenantTx, ctx: TenantContext, row: ItemRow) {
  const totals = await itemTotals(tx, ctx.organizationId, [row.id]);
  return toItemDto(row, totals.get(row.id));
}

async function warehouseDto(tx: TenantTx, ctx: TenantContext, row: WarehouseRow) {
  const values = await warehouseValues(tx, ctx.organizationId, [row.id]);
  return toWarehouseDto(row, values.get(row.id)?.value);
}

/** Items (the material master) and warehouses (central and site stores). */
export function createStockCatalogService(prisma: PrismaClient) {
  return {
    async listItems(
      ctx: TenantContext,
      query: InventoryItemListQuery,
    ): Promise<{ items: InventoryItemDto[]; meta: CursorPageMeta }> {
      return withTenant(prisma, ctx, async (tx) => {
        const only = query.lowStock ? await lowStockItemIds(tx, ctx.organizationId) : null;
        const rows = await listItems(tx, ctx.organizationId, query, only);
        const page = toCursorPage(rows, query);
        const totals = await itemTotals(
          tx,
          ctx.organizationId,
          page.items.map((r) => r.id),
        );
        return { items: page.items.map((r) => toItemDto(r, totals.get(r.id))), meta: page.meta };
      });
    },

    async getItem(ctx: TenantContext, itemId: string): Promise<InventoryItemDto> {
      return withTenant(prisma, ctx, async (tx) =>
        itemDto(tx, ctx, await loadItem(tx, ctx, itemId)),
      );
    },

    async createItem(ctx: TenantContext, input: InventoryItemInput): Promise<InventoryItemDto> {
      try {
        return await withTenant(prisma, ctx, async (tx) => {
          const id = uuidv7();
          const value = await nextSequenceValue(tx, ctx.organizationId, ITEM_SEQUENCE_KEY);
          const itemCode = formatSequence(ITEM_CODE_PREFIX, value);
          const data = {
            name: input.name,
            category: input.category ?? null,
            unit: input.unit,
            reorderLevel: input.reorderLevel ?? null,
            description: input.description ?? null,
          };
          await tx.inventoryItem.create({
            data: {
              id,
              organizationId: ctx.organizationId,
              itemCode,
              createdByMemberId: ctx.memberId,
              ...data,
            },
            select: { id: true },
          });
          await writeAudit(tx, ctx, {
            action: 'inventory_item.created',
            entityType: 'inventory_item',
            entityId: id,
            entityLabel: itemLabel({ itemCode, name: data.name }),
            after: { itemCode, ...itemAudit(data) },
          });
          return itemDto(tx, ctx, await loadItem(tx, ctx, id));
        });
      } catch (err) {
        if (isItemNameViolation(err)) throw itemNameTaken();
        throw err;
      }
    },

    /** The unit is fixed once stock has moved (quantities would change meaning). */
    async updateItem(
      ctx: TenantContext,
      itemId: string,
      input: InventoryItemUpdateInput,
    ): Promise<InventoryItemDto> {
      try {
        return await withTenant(prisma, ctx, async (tx) => {
          const before = await loadItem(tx, ctx, itemId);
          if (before.archivedAt) throw invalidState('Archived items cannot be changed.');
          if (
            input.unit !== before.unit &&
            (await itemHasMovements(tx, ctx.organizationId, before.id))
          ) {
            throw invalidField('unit', 'The unit cannot change once stock has moved');
          }
          const data = {
            name: input.name,
            category: input.category ?? null,
            unit: input.unit,
            reorderLevel: input.reorderLevel ?? null,
            description: input.description ?? null,
          };
          const updated = await tx.inventoryItem.updateMany({
            where: { id: before.id, organizationId: ctx.organizationId, version: input.version },
            data: { ...data, version: { increment: 1 } },
          });
          if (updated.count === 0) throw versionConflict();
          const after = await loadItem(tx, ctx, before.id);
          const changes = diff(itemAudit(before), itemAudit(after));
          if (changes) {
            await writeAudit(tx, ctx, {
              action: 'inventory_item.updated',
              entityType: 'inventory_item',
              entityId: after.id,
              entityLabel: itemLabel(after),
              ...changes,
            });
          }
          return itemDto(tx, ctx, after);
        });
      } catch (err) {
        if (isItemNameViolation(err)) throw itemNameTaken();
        throw err;
      }
    },

    /** Only an item with no stock anywhere and no adjustment waiting. */
    async archiveItem(ctx: TenantContext, itemId: string): Promise<void> {
      await withTenant(prisma, ctx, async (tx) => {
        const row = await loadItem(tx, ctx, itemId);
        if (row.archivedAt) throw invalidState('This item is already archived.');
        const totals = await itemTotals(tx, ctx.organizationId, [row.id]);
        if (totals.get(row.id)?.quantity?.gt(0)) {
          throw invalidState('Issue, transfer or adjust out the remaining stock first.');
        }
        if (await hasPendingAdjustment(tx, ctx.organizationId, { itemId: row.id })) {
          throw invalidState('An adjustment of this item is waiting for approval.');
        }
        await tx.inventoryItem.updateMany({
          where: { id: row.id, organizationId: ctx.organizationId },
          data: { archivedAt: new Date(), version: { increment: 1 } },
        });
        await writeAudit(tx, ctx, {
          action: 'inventory_item.archived',
          entityType: 'inventory_item',
          entityId: row.id,
          entityLabel: itemLabel(row),
        });
      });
    },

    async listWarehouses(ctx: TenantContext, includeArchived: boolean): Promise<WarehouseDto[]> {
      return withTenant(prisma, ctx, async (tx) => {
        const rows = await listWarehouses(tx, ctx.organizationId, includeArchived);
        const values = await warehouseValues(
          tx,
          ctx.organizationId,
          rows.map((r) => r.id),
        );
        return rows.map((r) => toWarehouseDto(r, values.get(r.id)?.value));
      });
    },

    async createWarehouse(ctx: TenantContext, input: WarehouseInput): Promise<WarehouseDto> {
      try {
        return await withTenant(prisma, ctx, async (tx) => {
          const data = {
            code: input.code,
            name: input.name,
            projectId: input.projectId ?? null,
            address: input.address ?? null,
          };
          await assertProjectUsable(tx, ctx, data.projectId);
          const id = uuidv7();
          await tx.warehouse.create({
            data: {
              id,
              organizationId: ctx.organizationId,
              createdByMemberId: ctx.memberId,
              ...data,
            },
            select: { id: true },
          });
          await writeAudit(tx, ctx, {
            action: 'warehouse.created',
            entityType: 'warehouse',
            entityId: id,
            entityLabel: warehouseLabel(data),
            after: warehouseAudit(data),
          });
          return warehouseDto(tx, ctx, await loadWarehouse(tx, ctx, id));
        });
      } catch (err) {
        if (isUniqueViolation(err, 'code')) throw warehouseCodeTaken();
        throw err;
      }
    },

    /** The project of a store changes only while it holds no stock. */
    async updateWarehouse(
      ctx: TenantContext,
      warehouseId: string,
      input: WarehouseUpdateInput,
    ): Promise<WarehouseDto> {
      try {
        return await withTenant(prisma, ctx, async (tx) => {
          const before = await loadWarehouse(tx, ctx, warehouseId);
          if (before.archivedAt) throw invalidState('Archived warehouses cannot be changed.');
          const data = {
            code: input.code,
            name: input.name,
            projectId: input.projectId ?? null,
            address: input.address ?? null,
          };
          if (data.projectId !== before.projectId) {
            await assertProjectUsable(tx, ctx, data.projectId);
            const values = await warehouseValues(tx, ctx.organizationId, [before.id]);
            if (values.get(before.id)?.quantity?.gt(0)) {
              throw invalidField('projectId', 'Move the stock out before changing the project');
            }
          }
          const updated = await tx.warehouse.updateMany({
            where: { id: before.id, organizationId: ctx.organizationId, version: input.version },
            data: { ...data, version: { increment: 1 } },
          });
          if (updated.count === 0) throw versionConflict();
          const after = await loadWarehouse(tx, ctx, before.id);
          const changes = diff(warehouseAudit(before), warehouseAudit(after));
          if (changes) {
            await writeAudit(tx, ctx, {
              action: 'warehouse.updated',
              entityType: 'warehouse',
              entityId: after.id,
              entityLabel: warehouseLabel(after),
              ...changes,
            });
          }
          return warehouseDto(tx, ctx, after);
        });
      } catch (err) {
        if (isUniqueViolation(err, 'code')) throw warehouseCodeTaken();
        throw err;
      }
    },

    /** Only an empty warehouse with no adjustment waiting. */
    async archiveWarehouse(ctx: TenantContext, warehouseId: string): Promise<void> {
      await withTenant(prisma, ctx, async (tx) => {
        const row = await loadWarehouse(tx, ctx, warehouseId);
        if (row.archivedAt) throw invalidState('This warehouse is already archived.');
        const values = await warehouseValues(tx, ctx.organizationId, [row.id]);
        if (values.get(row.id)?.quantity?.gt(0)) {
          throw invalidState('Move or adjust out the remaining stock first.');
        }
        if (await hasPendingAdjustment(tx, ctx.organizationId, { warehouseId: row.id })) {
          throw invalidState('An adjustment in this warehouse is waiting for approval.');
        }
        await tx.warehouse.updateMany({
          where: { id: row.id, organizationId: ctx.organizationId },
          data: { archivedAt: new Date(), version: { increment: 1 } },
        });
        await writeAudit(tx, ctx, {
          action: 'warehouse.archived',
          entityType: 'warehouse',
          entityId: row.id,
          entityLabel: warehouseLabel(row),
        });
      });
    },
  };
}
