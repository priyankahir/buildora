import type {
  CursorPageMeta,
  ProcurementReasonInput,
  ProcurementVersionInput,
  PurchaseListQuery,
  PurchaseRequestDetailDto,
  PurchaseRequestDto,
  PurchaseRequestInput,
  PurchaseRequestStatus,
  QuotationDto,
  QuotationInput,
} from '@buildora/shared';
import { PURCHASE_REQUEST_STATUSES } from '@buildora/shared';
import { Prisma, type PrismaClient } from '../../database/prisma.js';
import { withTenant, type TenantTx } from '../../database/tenant.js';
import { NotFoundError } from '../../shared/errors/app-error.js';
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
import { dateOnly } from '../stock/stock-documents.service.js';
import {
  assertSeesRequest,
  forbidden,
  holdsForRequest,
  invalidState,
  requestVisibilityWhere,
} from './procurement-access.js';
import {
  lineAmounts,
  money,
  sumAmounts,
  toQuotationDto,
  toRequestDto,
  toRequestLineDto,
} from './procurement.mapper.js';
import {
  findRequest,
  listRequestLines,
  lockRow,
  orderedByRequestLine,
  quotationSelect,
  requestSelect,
  type RequestRow,
} from './procurement.repository.js';

const D = (v: string | number | Prisma.Decimal) => new Prisma.Decimal(v);
const ZERO = D(0);

async function loadRequest(tx: TenantTx, ctx: TenantContext, id: string): Promise<RequestRow> {
  const row = await findRequest(tx, ctx.organizationId, id);
  if (!row) throw new NotFoundError('Purchase request not found.');
  assertSeesRequest(ctx, row);
  return row;
}

/** An active supplier of this organization (contractors cannot be ordered from). */
export async function loadSupplier(tx: TenantTx, ctx: TenantContext, vendorId: string) {
  if (!ctx.permissions.has('vendor.view')) {
    throw forbidden('You need permission to view suppliers to choose one.');
  }
  const vendor = await tx.vendor.findFirst({
    where: { organizationId: ctx.organizationId, id: vendorId },
    select: { id: true, vendorCode: true, name: true, isSupplier: true, archivedAt: true },
  });
  if (!vendor || !vendor.isSupplier || vendor.archivedAt) {
    throw invalidField('vendorId', 'Choose an active supplier');
  }
  return vendor;
}

async function requestDetail(
  tx: TenantTx,
  ctx: TenantContext,
  row: RequestRow,
): Promise<PurchaseRequestDetailDto> {
  const lines = await listRequestLines(tx, ctx.organizationId, row.id);
  const progress = await orderedByRequestLine(tx, ctx.organizationId, row.id);
  const approval = await approvalFor(tx, ctx, 'PURCHASE_REQUEST', row.id);
  const orders = await tx.purchaseOrder.findMany({
    where: { organizationId: ctx.organizationId, requestId: row.id },
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      poNumber: true,
      status: true,
      total: true,
      vendor: { select: { name: true } },
    },
  });
  return {
    ...toRequestDto(row),
    lines: lines.map((l) => toRequestLineDto(l, progress.get(l.id))),
    approval,
    orders: orders.map((o) => ({
      id: o.id,
      poNumber: o.poNumber,
      status: o.status,
      vendorName: o.vendor.name,
      total: o.total.toFixed(2),
    })),
  };
}

/** Lock a request that is still waiting (approval decisions and withdrawal). */
async function lockPending(tx: TenantTx, ctx: TenantContext, id: string): Promise<RequestRow> {
  await lockRow(tx, 'purchase_requests', ctx.organizationId, id);
  const row = await findRequest(tx, ctx.organizationId, id);
  if (!row) throw new NotFoundError('Purchase request not found.');
  if (row.status !== 'PENDING_APPROVAL') {
    throw invalidState('Only a purchase request waiting for approval can change this way.');
  }
  return row;
}

/** What the approvals engine does when a purchase request is decided. */
export const purchaseRequestApprovalHandler: ApprovalHandler = {
  async onApproved(tx, ctx, requestId) {
    const row = await lockPending(tx, ctx, requestId);
    await tx.purchaseRequest.updateMany({
      where: { organizationId: ctx.organizationId, id: row.id },
      data: { status: 'APPROVED', decidedAt: new Date(), version: { increment: 1 } },
    });
    await writeAudit(tx, ctx, {
      action: 'purchase_request.approved',
      entityType: 'purchase_request',
      entityId: row.id,
      entityLabel: row.requestNumber,
    });
  },
  async onRejected(tx, ctx, requestId, reason) {
    const row = await lockPending(tx, ctx, requestId);
    await tx.purchaseRequest.updateMany({
      where: { organizationId: ctx.organizationId, id: row.id },
      data: {
        status: 'REJECTED',
        decidedAt: new Date(),
        rejectionReason: reason,
        version: { increment: 1 },
      },
    });
    await writeAudit(tx, ctx, {
      action: 'purchase_request.rejected',
      entityType: 'purchase_request',
      entityId: row.id,
      entityLabel: row.requestNumber,
      after: { reason },
    });
  },
};

export function createPurchaseRequestsService(prisma: PrismaClient) {
  return {
    async list(
      ctx: TenantContext,
      query: PurchaseListQuery,
    ): Promise<{ items: PurchaseRequestDto[]; meta: CursorPageMeta }> {
      return withTenant(prisma, ctx, async (tx) => {
        const status = (PURCHASE_REQUEST_STATUSES as readonly string[]).includes(query.status ?? '')
          ? (query.status as PurchaseRequestStatus)
          : undefined;
        const rows = await tx.purchaseRequest.findMany({
          where: {
            AND: [
              { organizationId: ctx.organizationId },
              requestVisibilityWhere(ctx),
              status ? { status } : {},
              query.q ? { requestNumber: { contains: query.q, mode: 'insensitive' } } : {},
              query.cursor ? { id: { lt: query.cursor } } : {},
            ],
          },
          orderBy: { id: 'desc' },
          take: query.pageSize + 1,
          select: requestSelect,
        });
        const page = toCursorPage(rows, query);
        return { items: page.items.map(toRequestDto), meta: page.meta };
      });
    },

    async get(ctx: TenantContext, id: string): Promise<PurchaseRequestDetailDto> {
      return withTenant(prisma, ctx, async (tx) =>
        requestDetail(tx, ctx, await loadRequest(tx, ctx, id)),
      );
    },

    async create(
      ctx: TenantContext,
      input: PurchaseRequestInput,
    ): Promise<PurchaseRequestDetailDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const warehouse = await tx.warehouse.findFirst({
          where: { organizationId: ctx.organizationId, id: input.warehouseId },
          select: { id: true, code: true, projectId: true, archivedAt: true },
        });
        if (!warehouse || warehouse.archivedAt) {
          throw invalidField('warehouseId', 'Choose an active store');
        }
        // A site store's goods are for its own project.
        if (warehouse.projectId && input.projectId && input.projectId !== warehouse.projectId) {
          throw invalidField('projectId', 'This site store belongs to another project');
        }
        const projectId = warehouse.projectId ?? input.projectId ?? null;
        if (projectId) {
          const project = await tx.project.findFirst({
            where: { organizationId: ctx.organizationId, id: projectId, archivedAt: null },
            select: { id: true },
          });
          if (!project) throw invalidField('projectId', 'Choose an active project');
        }
        if (!holdsForRequest(ctx, projectId, 'procurement.request.create')) {
          throw forbidden(
            projectId
              ? 'You may not raise purchase requests for this project.'
              : 'Requests for general stock need the permission organization-wide.',
          );
        }
        const items = await tx.inventoryItem.findMany({
          where: {
            organizationId: ctx.organizationId,
            id: { in: input.lines.map((l) => l.itemId) },
          },
          select: { id: true, name: true, unit: true, archivedAt: true },
        });
        input.lines.forEach((l, i) => {
          const item = items.find((x) => x.id === l.itemId);
          if (!item || item.archivedAt)
            throw invalidField(`lines[${i}].itemId`, 'Choose an active item');
        });
        const estimatedAmount = input.lines.reduce(
          (sum, l) => sum.add(l.estimatedRate ? money(D(l.quantity).mul(l.estimatedRate)) : ZERO),
          ZERO,
        );

        const id = uuidv7();
        const requestNumber = formatSequence(
          'PR',
          await nextSequenceValue(tx, ctx.organizationId, 'purchase_request'),
        );
        await tx.purchaseRequest.create({
          data: {
            id,
            organizationId: ctx.organizationId,
            requestNumber,
            status: 'PENDING_APPROVAL',
            warehouseId: warehouse.id,
            projectId,
            neededBy: input.neededBy ? dateOnly(input.neededBy) : null,
            notes: input.notes ?? null,
            estimatedAmount,
            requestedByMemberId: ctx.memberId,
          },
          select: { id: true },
        });
        await tx.purchaseRequestLine.createMany({
          data: input.lines.map((l, i) => ({
            id: uuidv7(),
            organizationId: ctx.organizationId,
            requestId: id,
            lineNo: i + 1,
            itemId: l.itemId,
            quantity: D(l.quantity),
            estimatedRate: l.estimatedRate ? D(l.estimatedRate) : null,
          })),
        });
        await openApproval(tx, ctx, {
          entityType: 'PURCHASE_REQUEST',
          entityId: id,
          entityLabel: requestNumber,
          amount: estimatedAmount,
          projectId,
        });
        await writeAudit(tx, ctx, {
          action: 'purchase_request.created',
          entityType: 'purchase_request',
          entityId: id,
          entityLabel: requestNumber,
          after: {
            warehouse: warehouse.code,
            projectId,
            estimatedAmount: estimatedAmount.toFixed(2),
            lines: input.lines.map((l) => {
              const item = items.find((x) => x.id === l.itemId);
              return `${item?.name ?? l.itemId}: ${l.quantity} ${item?.unit ?? ''}`;
            }),
          },
        });
        return requestDetail(tx, ctx, await loadRequest(tx, ctx, id));
      });
    },

    /** The requester withdraws a request that is still waiting. */
    async withdraw(
      ctx: TenantContext,
      id: string,
      input: ProcurementVersionInput,
    ): Promise<PurchaseRequestDetailDto> {
      return withTenant(prisma, ctx, async (tx) => {
        await loadRequest(tx, ctx, id);
        // Lock order: the approval request first, then the document.
        await cancelApproval(tx, ctx, 'PURCHASE_REQUEST', id);
        const row = await lockPending(tx, ctx, id);
        if (row.requestedByMemberId !== ctx.memberId) {
          throw forbidden('Only the person who raised this request can withdraw it.');
        }
        if (row.version !== input.version) throw versionConflict();
        await tx.purchaseRequest.updateMany({
          where: { organizationId: ctx.organizationId, id: row.id },
          data: { status: 'CANCELLED', decidedAt: new Date(), version: { increment: 1 } },
        });
        await writeAudit(tx, ctx, {
          action: 'purchase_request.withdrawn',
          entityType: 'purchase_request',
          entityId: row.id,
          entityLabel: row.requestNumber,
        });
        return requestDetail(tx, ctx, await loadRequest(tx, ctx, id));
      });
    },

    /** No more orders against an approved request (e.g. the rest is no longer needed). */
    async close(
      ctx: TenantContext,
      id: string,
      input: ProcurementReasonInput,
    ): Promise<PurchaseRequestDetailDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const seen = await loadRequest(tx, ctx, id);
        if (
          !ctx.permissions.has('procurement.po.create') &&
          !holdsForRequest(ctx, seen.projectId, 'procurement.request.approve')
        ) {
          throw forbidden();
        }
        await lockRow(tx, 'purchase_requests', ctx.organizationId, id);
        const row = await loadRequest(tx, ctx, id);
        if (row.status !== 'APPROVED')
          throw invalidState('Only an approved request can be closed.');
        if (row.version !== input.version) throw versionConflict();
        await tx.purchaseRequest.updateMany({
          where: { organizationId: ctx.organizationId, id: row.id },
          data: { status: 'CLOSED', closedReason: input.reason, version: { increment: 1 } },
        });
        await writeAudit(tx, ctx, {
          action: 'purchase_request.closed',
          entityType: 'purchase_request',
          entityId: row.id,
          entityLabel: row.requestNumber,
          after: { reason: input.reason },
        });
        return requestDetail(tx, ctx, await loadRequest(tx, ctx, id));
      });
    },

    // ─── Quotations ────────────────────────────────────────────────────────────

    async listQuotations(ctx: TenantContext, requestId: string): Promise<QuotationDto[]> {
      return withTenant(prisma, ctx, async (tx) => {
        await loadRequest(tx, ctx, requestId);
        const rows = await tx.vendorQuotation.findMany({
          where: { organizationId: ctx.organizationId, requestId },
          orderBy: { createdAt: 'asc' },
          select: quotationSelect,
        });
        return rows.map(toQuotationDto);
      });
    },

    async recordQuotation(
      ctx: TenantContext,
      requestId: string,
      input: QuotationInput,
    ): Promise<QuotationDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const request = await loadRequest(tx, ctx, requestId);
        if (request.status !== 'APPROVED') {
          throw invalidState('Quotations are recorded for approved requests only.');
        }
        const today = todayIn(await loadOrgTimeZone(tx, ctx.organizationId));
        if (input.quotationDate > today)
          throw invalidField('quotationDate', 'Cannot be in the future');
        if (input.validUntil && input.validUntil < input.quotationDate) {
          throw invalidField('validUntil', 'Must be on or after the quotation date');
        }
        const vendor = await loadSupplier(tx, ctx, input.vendorId);
        const requestLines = await listRequestLines(tx, ctx.organizationId, requestId);
        const lines = input.lines.map((l, i) => {
          const rl = requestLines.find((r) => r.id === l.requestLineId);
          if (!rl) throw invalidField(`lines[${i}].requestLineId`, 'Not an item of this request');
          const rate = D(l.rate);
          const gstRate = D(l.gstRate);
          return { rl, rate, gstRate, ...lineAmounts(rl.quantity, rate, gstRate) };
        });
        const totals = sumAmounts(lines);
        const id = uuidv7();
        const quotationNumber = formatSequence(
          'QT',
          await nextSequenceValue(tx, ctx.organizationId, 'vendor_quotation'),
        );
        await tx.vendorQuotation.create({
          data: {
            id,
            organizationId: ctx.organizationId,
            quotationNumber,
            requestId,
            vendorId: vendor.id,
            status: 'ACTIVE',
            vendorReference: input.vendorReference ?? null,
            quotationDate: dateOnly(input.quotationDate),
            validUntil: input.validUntil ? dateOnly(input.validUntil) : null,
            deliveryDays: input.deliveryDays ?? null,
            notes: input.notes ?? null,
            ...totals,
            createdByMemberId: ctx.memberId,
          },
          select: { id: true },
        });
        await tx.vendorQuotationLine.createMany({
          data: lines.map((l) => ({
            id: uuidv7(),
            organizationId: ctx.organizationId,
            quotationId: id,
            requestLineId: l.rl.id,
            itemId: l.rl.itemId,
            quantity: l.rl.quantity,
            rate: l.rate,
            gstRate: l.gstRate,
            taxableValue: l.taxableValue,
            gstAmount: l.gstAmount,
          })),
        });
        await writeAudit(tx, ctx, {
          action: 'quotation.recorded',
          entityType: 'quotation',
          entityId: id,
          entityLabel: quotationNumber,
          after: {
            request: request.requestNumber,
            vendor: `${vendor.vendorCode} ${vendor.name}`,
            total: totals.total.toFixed(2),
            lines: lines.map(
              (l) => `${l.rl.item.name}: ${l.rate.toFixed(4)} + GST ${l.gstRate.toFixed(0)}%`,
            ),
          },
        });
        const row = await tx.vendorQuotation.findFirstOrThrow({
          where: { organizationId: ctx.organizationId, id },
          select: quotationSelect,
        });
        return toQuotationDto(row);
      });
    },

    async cancelQuotation(
      ctx: TenantContext,
      quotationId: string,
      input: ProcurementVersionInput,
    ): Promise<QuotationDto> {
      return withTenant(prisma, ctx, async (tx) => {
        await lockRow(tx, 'vendor_quotations', ctx.organizationId, quotationId);
        const row = await tx.vendorQuotation.findFirst({
          where: { organizationId: ctx.organizationId, id: quotationId },
          select: quotationSelect,
        });
        if (!row) throw new NotFoundError('Quotation not found.');
        if (row.status !== 'ACTIVE')
          throw invalidState('Only a quotation not yet ordered can be cancelled.');
        if (row.version !== input.version) throw versionConflict();
        await tx.vendorQuotation.updateMany({
          where: { organizationId: ctx.organizationId, id: row.id },
          data: { status: 'CANCELLED', version: { increment: 1 } },
        });
        await writeAudit(tx, ctx, {
          action: 'quotation.cancelled',
          entityType: 'quotation',
          entityId: row.id,
          entityLabel: row.quotationNumber,
        });
        const updated = await tx.vendorQuotation.findFirstOrThrow({
          where: { organizationId: ctx.organizationId, id: row.id },
          select: quotationSelect,
        });
        return toQuotationDto(updated);
      });
    },
  };
}

export type PurchaseRequestsService = ReturnType<typeof createPurchaseRequestsService>;
