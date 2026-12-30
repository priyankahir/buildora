import {
  ErrorCode,
  type CursorPageMeta,
  type ProjectConsumptionDto,
  type StockBalanceDto,
  type StockBalanceQuery,
  type StockLedgerEntryDto,
  type StockLedgerQuery,
  type StockUnit,
} from '@buildora/shared';
import { Prisma, type PrismaClient } from '../../database/prisma.js';
import { withTenant } from '../../database/tenant.js';
import { AppError } from '../../shared/errors/app-error.js';
import { toCursorPage } from '../../shared/pagination.js';
import type { TenantContext } from '../../types/context.js';
import { createStockCatalogService } from './stock-catalog.service.js';
import { createStockDocumentsService } from './stock-documents.service.js';
import { money, qty, toBalanceDto, toLedgerDto } from './stock.mapper.js';
import { findItems, listBalances, listLedger, projectMovements } from './stock.repository.js';

const ZERO = new Prisma.Decimal(0);

/**
 * Materials inventory (Phase 7.2): the item master and warehouses
 * (stock-catalog.service.ts), stock documents (stock-documents.service.ts) and the stock
 * reports below. Permissions are organization-wide (`inventory.*`).
 */
export function createStockService(prisma: PrismaClient) {
  return {
    ...createStockCatalogService(prisma),
    ...createStockDocumentsService(prisma),

    /** What is in stock, per warehouse and item, at weighted average cost. */
    async balances(ctx: TenantContext, query: StockBalanceQuery): Promise<StockBalanceDto[]> {
      return withTenant(prisma, ctx, async (tx) => {
        const rows = await listBalances(tx, ctx.organizationId, query);
        return rows.map(toBalanceDto);
      });
    },

    /** Every movement of one item, newest first, with the warehouse balance after it. */
    async ledger(
      ctx: TenantContext,
      query: StockLedgerQuery,
    ): Promise<{ items: StockLedgerEntryDto[]; meta: CursorPageMeta }> {
      return withTenant(prisma, ctx, async (tx) => {
        const rows = await listLedger(tx, ctx.organizationId, query);
        const page = toCursorPage(rows, query);
        return { items: page.items.map(toLedgerDto), meta: page.meta };
      });
    },

    /** Material issued to a project, net of returns, per item. */
    async projectConsumption(
      ctx: TenantContext,
      projectId: string,
    ): Promise<ProjectConsumptionDto[]> {
      return withTenant(prisma, ctx, async (tx) => {
        const project = await tx.project.findFirst({
          where: { id: projectId, organizationId: ctx.organizationId },
          select: { id: true },
        });
        if (!project) throw new AppError(ErrorCode.NOT_FOUND, 'Project not found.');
        const groups = await projectMovements(tx, ctx.organizationId, projectId);
        const byItem = new Map<
          string,
          { issuedQ: Prisma.Decimal; returnedQ: Prisma.Decimal; netV: Prisma.Decimal }
        >();
        for (const g of groups) {
          const e = byItem.get(g.itemId) ?? { issuedQ: ZERO, returnedQ: ZERO, netV: ZERO };
          const q = g._sum.quantity ?? ZERO;
          const v = g._sum.value ?? ZERO;
          // Issues are stored negative, returns positive.
          if (g.type === 'ISSUE') e.issuedQ = e.issuedQ.add(q.neg());
          else e.returnedQ = e.returnedQ.add(q);
          e.netV = e.netV.sub(v);
          byItem.set(g.itemId, e);
        }
        const items = await findItems(tx, ctx.organizationId, [...byItem.keys()]);
        return items
          .map((item) => {
            const e = byItem.get(item.id) ?? { issuedQ: ZERO, returnedQ: ZERO, netV: ZERO };
            return {
              item: {
                id: item.id,
                itemCode: item.itemCode,
                name: item.name,
                unit: item.unit as StockUnit,
              },
              issuedQuantity: qty(e.issuedQ),
              returnedQuantity: qty(e.returnedQ),
              netQuantity: qty(e.issuedQ.sub(e.returnedQ)),
              netValue: money(e.netV),
            };
          })
          .sort((a, b) => a.item.name.localeCompare(b.item.name));
      });
    },
  };
}

export type StockService = ReturnType<typeof createStockService>;
