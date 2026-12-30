import {
  ErrorCode,
  STOCK_DOCUMENT_PREFIX,
  type AuditAction,
  type CursorPageMeta,
  type StockAdjustmentInput,
  type StockCancelInput,
  type StockDocumentDetailDto,
  type StockDocumentDto,
  type StockDocumentListQuery,
  type StockDocumentType,
  type StockIssueInput,
  type StockTransferInput,
} from '@buildora/shared';
import { Prisma, type PrismaClient } from '../../database/prisma.js';
import { withTenant, type TenantTx } from '../../database/tenant.js';
import { AppError } from '../../shared/errors/app-error.js';
import { uuidv7 } from '../../shared/ids.js';
import { toCursorPage } from '../../shared/pagination.js';
import type { TenantContext } from '../../types/context.js';
import { approvalFor, cancelApproval, openApproval } from '../approvals/approval-engine.js';
import type { ApprovalHandler } from '../approvals/approvals.service.js';
import { writeAudit } from '../audit/audit.writer.js';
import { invalidField } from '../bookings/booking-common.js';
import { todayIn } from '../bookings/booking-pricing.js';
import { loadOrgTimeZone } from '../crm/crm-time.js';
import { versionConflict } from '../projects/projects.service.js';
import { formatSequence, nextSequenceValue } from '../sequences/document-sequence.js';
import { toDocumentDetailDto, toDocumentDto } from './stock.mapper.js';
import {
  documentValue,
  planMoves,
  writeMoves,
  type MoveInput,
  type PlannedMove,
  type StockNames,
} from './stock-posting.js';
import {
  findDocument,
  findItems,
  findWarehouses,
  listDocumentTransactions,
  listDocuments,
  listLines,
  lockDocumentRow,
  type DocumentRow,
} from './stock.repository.js';

const D = (v: string | number | Prisma.Decimal) => new Prisma.Decimal(v);
const notFound = () => new AppError(ErrorCode.NOT_FOUND, 'Stock document not found.');
const invalidState = (message: string) => new AppError(ErrorCode.INVALID_STATE, message);

/**
 * What an adjustment is worth, to choose its approval rule: IN lines at the entered rate,
 * OUT lines at the store's current average cost (the exact value is set when approved).
 */
async function estimateAdjustment(
  tx: TenantTx,
  ctx: TenantContext,
  input: StockAdjustmentInput,
): Promise<Prisma.Decimal> {
  const balances = await tx.stockBalance.findMany({
    where: {
      organizationId: ctx.organizationId,
      warehouseId: input.warehouseId,
      itemId: { in: input.lines.map((l) => l.itemId) },
    },
    select: { itemId: true, quantity: true, value: true },
  });
  const avg = new Map(
    balances.map((b) => [b.itemId, b.quantity.gt(0) ? b.value.div(b.quantity) : D(0)]),
  );
  return input.lines.reduce((sum, l) => {
    const rate = l.direction === 'IN' ? D(l.unitCost ?? 0) : (avg.get(l.itemId) ?? D(0));
    return sum.add(rate.mul(l.quantity));
  }, D(0));
}

export const sequenceKey = (type: StockDocumentType) => `stock_${type.toLowerCase()}`;
export const dateOnly = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

interface DocumentScope {
  warehouseIds: string[];
  itemIds: string[];
  projectId?: string | null;
  documentDate: string;
}

/**
 * Check what a movement refers to: active warehouses and items of this organization,
 * an active project (issues/returns), a date that is not in the future. A site store
 * only serves its own project. Returns the names used in error messages.
 */
async function checkScope(
  tx: TenantTx,
  ctx: TenantContext,
  s: DocumentScope,
): Promise<StockNames & { warehouseProjectId: string | null }> {
  const today = todayIn(await loadOrgTimeZone(tx, ctx.organizationId));
  if (s.documentDate > today) throw invalidField('documentDate', 'Cannot be in the future');

  const warehouses = await findWarehouses(tx, ctx.organizationId, s.warehouseIds);
  s.warehouseIds.forEach((id, i) => {
    const w = warehouses.find((x) => x.id === id);
    if (!w || w.archivedAt) {
      throw invalidField(i === 0 ? 'warehouseId' : 'toWarehouseId', 'Choose an active warehouse');
    }
  });
  if (s.projectId !== undefined && s.projectId !== null) {
    const project = await tx.project.findFirst({
      where: { id: s.projectId, organizationId: ctx.organizationId, archivedAt: null },
      select: { id: true },
    });
    if (!project) throw invalidField('projectId', 'Choose an active project');
    const store = warehouses[0];
    if (store?.projectId && store.projectId !== s.projectId) {
      throw invalidField(
        'warehouseId',
        `${store.code} is the site store of ${store.project?.name ?? 'another project'}`,
      );
    }
  }
  const items = await findItems(tx, ctx.organizationId, s.itemIds);
  s.itemIds.forEach((id, i) => {
    const item = items.find((x) => x.id === id);
    if (!item || item.archivedAt) throw invalidField(`lines[${i}].itemId`, 'Choose an active item');
  });
  return {
    items: new Map(items.map((i) => [i.id, { name: i.name, unit: i.unit }])),
    warehouses: new Map(warehouses.map((w) => [w.id, { code: w.code }])),
    warehouseProjectId: warehouses.find((w) => w.id === s.warehouseIds[0])?.projectId ?? null,
  };
}

async function reload(tx: TenantTx, ctx: TenantContext, id: string): Promise<DocumentRow> {
  const row = await findDocument(tx, ctx.organizationId, id);
  if (!row) throw notFound();
  return row;
}

async function detail(tx: TenantTx, ctx: TenantContext, row: DocumentRow) {
  const lines = await listLines(tx, ctx.organizationId, row.id);
  const txns = await listDocumentTransactions(tx, ctx.organizationId, row.id);
  const approval =
    row.type === 'ADJUSTMENT' ? await approvalFor(tx, ctx, 'STOCK_ADJUSTMENT', row.id) : null;
  return { ...toDocumentDetailDto(row, lines, txns), approval };
}

/** One readable line per move, e.g. "Cement OPC 53: OUT 10 BAG in MAIN, value 4200.00". */
export const auditLines = (planned: PlannedMove[], names: StockNames) =>
  planned.map((p) => {
    const item = names.items.get(p.itemId);
    const code = names.warehouses.get(p.warehouseId)?.code ?? p.warehouseId;
    return `${item?.name ?? p.itemId}: ${p.direction} ${p.quantity.toString()} ${item?.unit ?? ''} in ${code}, value ${p.value.toFixed(2)}`;
  });

/** Lock a waiting adjustment for a decision or withdrawal. */
async function lockPending(
  tx: TenantTx,
  ctx: TenantContext,
  documentId: string,
  version: number,
): Promise<DocumentRow> {
  await lockDocumentRow(tx, ctx.organizationId, documentId);
  const row = await reload(tx, ctx, documentId);
  if (row.type !== 'ADJUSTMENT' || row.status !== 'PENDING_APPROVAL') {
    throw invalidState('Only an adjustment waiting for approval can be decided or withdrawn.');
  }
  if (row.version !== version) throw versionConflict();
  return row;
}

/**
 * What happens to a stock adjustment when its approval request completes (approvals
 * engine, Phase 7.3). Runs in the decision's transaction after the request is locked.
 * Approving posts it now: IN lines at the entered rate, OUT lines at the current average
 * cost (INSUFFICIENT_STOCK rolls the whole decision back). The deciding member is recorded
 * as the decider (never the requester: engine and database CHECK).
 */
export const stockAdjustmentApprovalHandler: ApprovalHandler = {
  async onApproved(tx, ctx, documentId) {
    const pending = await reload(tx, ctx, documentId);
    const doc = await lockPending(tx, ctx, documentId, pending.version);
    const now = new Date();
    const lines = await listLines(tx, ctx.organizationId, doc.id);
    const names = await checkScope(tx, ctx, {
      warehouseIds: [doc.warehouseId],
      itemIds: lines.map((l) => l.itemId),
      documentDate: doc.documentDate.toISOString().slice(0, 10),
    });
    const moves: MoveInput[] = lines.map((l, i) => ({
      lineId: l.id,
      lineIndex: i,
      warehouseId: doc.warehouseId,
      itemId: l.itemId,
      type: 'ADJUSTMENT',
      direction: l.direction as 'IN' | 'OUT',
      quantity: l.quantity,
      projectId: null,
      ...(l.unitCost ? { unitCost: l.unitCost } : {}),
    }));
    const planned = await planMoves(tx, ctx.organizationId, moves, names);
    await writeMoves(tx, ctx, doc.id, planned);
    const totalValue = documentValue(planned, 'net');
    const updated = await tx.stockDocument.updateMany({
      where: { id: doc.id, organizationId: ctx.organizationId, version: doc.version },
      data: {
        status: 'POSTED',
        decidedByMemberId: ctx.memberId,
        decidedAt: now,
        postedAt: now,
        totalValue,
        version: { increment: 1 },
      },
    });
    if (updated.count === 0) throw versionConflict();
    await writeAudit(tx, ctx, {
      action: 'stock.adjustment_approved',
      entityType: 'stock_document',
      entityId: doc.id,
      entityLabel: doc.documentNumber,
      after: { totalValue: totalValue.toFixed(2), lines: auditLines(planned, names) },
    });
  },

  async onRejected(tx, ctx, documentId, reason) {
    const pending = await reload(tx, ctx, documentId);
    const doc = await lockPending(tx, ctx, documentId, pending.version);
    await tx.stockDocument.updateMany({
      where: { id: doc.id, organizationId: ctx.organizationId },
      data: {
        status: 'REJECTED',
        decidedByMemberId: ctx.memberId,
        decidedAt: new Date(),
        rejectionReason: reason,
        version: { increment: 1 },
      },
    });
    await writeAudit(tx, ctx, {
      action: 'stock.adjustment_rejected',
      entityType: 'stock_document',
      entityId: doc.id,
      entityLabel: doc.documentNumber,
      after: { reason },
    });
  },
};

/** Stock documents: issues, returns and transfers post at once; adjustments need approval. */
export function createStockDocumentsService(prisma: PrismaClient) {
  /**
   * Post a movement that needs no approval. Order inside the transaction: check scope,
   * lock and value (planMoves), take the document number, write document, lines, ledger.
   */
  async function postNow(
    ctx: TenantContext,
    type: 'ISSUE' | 'RETURN' | 'TRANSFER',
    input: {
      warehouseId: string;
      toWarehouseId?: string;
      projectId?: string;
      documentDate: string;
      notes?: string | null;
      lines: { itemId: string; quantity: string }[];
    },
  ): Promise<StockDocumentDetailDto> {
    return withTenant(prisma, ctx, async (tx) => {
      const names = await checkScope(tx, ctx, {
        warehouseIds: input.toWarehouseId
          ? [input.warehouseId, input.toWarehouseId]
          : [input.warehouseId],
        itemIds: input.lines.map((l) => l.itemId),
        projectId: input.projectId ?? null,
        documentDate: input.documentDate,
      });
      const lineIds = input.lines.map(() => uuidv7());
      const moves: MoveInput[] = [];
      input.lines.forEach((l, i) => {
        const base = {
          lineId: lineIds[i] as string,
          lineIndex: i,
          itemId: l.itemId,
          quantity: D(l.quantity),
          projectId: input.projectId ?? null,
        };
        if (type === 'ISSUE') {
          moves.push({ ...base, warehouseId: input.warehouseId, type, direction: 'OUT' });
        } else if (type === 'RETURN') {
          moves.push({ ...base, warehouseId: input.warehouseId, type, direction: 'IN' });
        } else {
          moves.push({
            ...base,
            warehouseId: input.warehouseId,
            type: 'TRANSFER_OUT',
            direction: 'OUT',
          });
          moves.push({
            ...base,
            warehouseId: input.toWarehouseId as string,
            type: 'TRANSFER_IN',
            direction: 'IN',
            valueOfMove: moves.length - 1,
          });
        }
      });
      const planned = await planMoves(tx, ctx.organizationId, moves, names);
      const source = planned.filter((p) => p.warehouseId === input.warehouseId);
      const totalValue = documentValue(source, type === 'RETURN' ? 'in' : 'out');

      const id = uuidv7();
      const number = await nextSequenceValue(tx, ctx.organizationId, sequenceKey(type));
      const documentNumber = formatSequence(STOCK_DOCUMENT_PREFIX[type], number);
      const now = new Date();
      await tx.stockDocument.create({
        data: {
          id,
          organizationId: ctx.organizationId,
          documentNumber,
          type,
          status: 'POSTED',
          documentDate: dateOnly(input.documentDate),
          warehouseId: input.warehouseId,
          toWarehouseId: input.toWarehouseId ?? null,
          projectId: input.projectId ?? null,
          notes: input.notes ?? null,
          totalValue,
          requestedByMemberId: ctx.memberId,
          postedAt: now,
        },
        select: { id: true },
      });
      await tx.stockDocumentLine.createMany({
        data: source.map((p) => ({
          id: p.lineId,
          organizationId: ctx.organizationId,
          documentId: id,
          lineNo: p.lineIndex + 1,
          itemId: p.itemId,
          quantity: p.quantity,
          direction: p.direction,
          unitCost: p.unitCost,
          value: p.value,
        })),
      });
      await writeMoves(tx, ctx, id, planned);

      const action: AuditAction =
        type === 'ISSUE'
          ? 'stock.issued'
          : type === 'RETURN'
            ? 'stock.returned'
            : 'stock.transferred';
      await writeAudit(tx, ctx, {
        action,
        entityType: 'stock_document',
        entityId: id,
        entityLabel: documentNumber,
        after: {
          documentNumber,
          warehouseId: input.warehouseId,
          toWarehouseId: input.toWarehouseId ?? null,
          projectId: input.projectId ?? null,
          documentDate: input.documentDate,
          totalValue: totalValue.toFixed(2),
          lines: auditLines(source, names),
        },
      });
      return detail(tx, ctx, await reload(tx, ctx, id));
    });
  }

  return {
    async listDocuments(
      ctx: TenantContext,
      query: StockDocumentListQuery,
    ): Promise<{ items: StockDocumentDto[]; meta: CursorPageMeta }> {
      return withTenant(prisma, ctx, async (tx) => {
        const rows = await listDocuments(tx, ctx.organizationId, query);
        const page = toCursorPage(rows, query);
        return { items: page.items.map(toDocumentDto), meta: page.meta };
      });
    },

    async getDocument(ctx: TenantContext, documentId: string): Promise<StockDocumentDetailDto> {
      return withTenant(prisma, ctx, async (tx) =>
        detail(tx, ctx, await reload(tx, ctx, documentId)),
      );
    },

    /** Material sent from a store to a project's site. */
    issue: (ctx: TenantContext, input: StockIssueInput) => postNow(ctx, 'ISSUE', input),

    /** Unused material back from a site, at most what was issued there from this store. */
    return: (ctx: TenantContext, input: StockIssueInput) => postNow(ctx, 'RETURN', input),

    /** Out of one store and into another, at the same value. */
    transfer: (ctx: TenantContext, input: StockTransferInput) => postNow(ctx, 'TRANSFER', input),

    /** An adjustment waits for someone else's approval; stock does not move yet. */
    async requestAdjustment(
      ctx: TenantContext,
      input: StockAdjustmentInput,
    ): Promise<StockDocumentDetailDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const names = await checkScope(tx, ctx, {
          warehouseIds: [input.warehouseId],
          itemIds: input.lines.map((l) => l.itemId),
          documentDate: input.documentDate,
        });
        const id = uuidv7();
        const number = await nextSequenceValue(tx, ctx.organizationId, sequenceKey('ADJUSTMENT'));
        const documentNumber = formatSequence(STOCK_DOCUMENT_PREFIX.ADJUSTMENT, number);
        await tx.stockDocument.create({
          data: {
            id,
            organizationId: ctx.organizationId,
            documentNumber,
            type: 'ADJUSTMENT',
            status: 'PENDING_APPROVAL',
            documentDate: dateOnly(input.documentDate),
            warehouseId: input.warehouseId,
            reason: input.reason,
            notes: input.notes ?? null,
            requestedByMemberId: ctx.memberId,
          },
          select: { id: true },
        });
        await tx.stockDocumentLine.createMany({
          data: input.lines.map((l, i) => ({
            id: uuidv7(),
            organizationId: ctx.organizationId,
            documentId: id,
            lineNo: i + 1,
            itemId: l.itemId,
            quantity: D(l.quantity),
            direction: l.direction,
            unitCost: l.direction === 'IN' && l.unitCost ? D(l.unitCost) : null,
          })),
        });
        await openApproval(tx, ctx, {
          entityType: 'STOCK_ADJUSTMENT',
          entityId: id,
          entityLabel: documentNumber,
          amount: await estimateAdjustment(tx, ctx, input),
          projectId: names.warehouseProjectId,
        });
        await writeAudit(tx, ctx, {
          action: 'stock.adjustment_requested',
          entityType: 'stock_document',
          entityId: id,
          entityLabel: documentNumber,
          after: {
            documentNumber,
            warehouseId: input.warehouseId,
            reason: input.reason,
            documentDate: input.documentDate,
            lines: input.lines.map((l) => {
              const item = names.items.get(l.itemId);
              const rate = l.direction === 'IN' ? ` at ${l.unitCost ?? ''}` : '';
              return `${item?.name ?? l.itemId}: ${l.direction} ${l.quantity} ${item?.unit ?? ''}${rate}`;
            }),
          },
        });
        return detail(tx, ctx, await reload(tx, ctx, id));
      });
    },

    /** The requester withdraws a waiting adjustment. */
    async withdrawAdjustment(
      ctx: TenantContext,
      documentId: string,
      input: StockCancelInput,
    ): Promise<StockDocumentDetailDto> {
      return withTenant(prisma, ctx, async (tx) => {
        // Lock order: the approval request first, then the document.
        await cancelApproval(tx, ctx, 'STOCK_ADJUSTMENT', documentId);
        const doc = await lockPending(tx, ctx, documentId, input.version);
        if (doc.requestedByMemberId !== ctx.memberId) {
          throw new AppError(
            ErrorCode.FORBIDDEN,
            'Only the person who requested this adjustment can withdraw it.',
          );
        }
        const updated = await tx.stockDocument.updateMany({
          where: { id: doc.id, organizationId: ctx.organizationId, version: input.version },
          data: {
            status: 'CANCELLED',
            decidedByMemberId: ctx.memberId,
            decidedAt: new Date(),
            version: { increment: 1 },
          },
        });
        if (updated.count === 0) throw versionConflict();
        await writeAudit(tx, ctx, {
          action: 'stock.adjustment_withdrawn',
          entityType: 'stock_document',
          entityId: doc.id,
          entityLabel: doc.documentNumber,
        });
        return detail(tx, ctx, await reload(tx, ctx, doc.id));
      });
    },
  };
}
