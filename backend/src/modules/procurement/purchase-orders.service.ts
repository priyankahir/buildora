import {
  OPEN_BILL_STATUSES,
  PURCHASE_ORDER_STATUSES,
  STOCK_DOCUMENT_PREFIX,
  type CursorPageMeta,
  type GoodsReceiptInput,
  type ProcurementReasonInput,
  type ProcurementVersionInput,
  type PurchaseListQuery,
  type PurchaseOrderDetailDto,
  type PurchaseOrderDto,
  type PurchaseOrderInput,
  type PurchaseOrderStatus,
} from '@buildora/shared';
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
import { toMemberRef } from '../customers/customers.mapper.js';
import { memberRefSelect } from '../customers/customers.repository.js';
import { loadOrgTimeZone } from '../crm/crm-time.js';
import { versionConflict } from '../projects/projects.service.js';
import { formatSequence, nextSequenceValue } from '../sequences/document-sequence.js';
import { auditLines, dateOnly, sequenceKey } from '../stock/stock-documents.service.js';
import { documentValue, planMoves, writeMoves, type MoveInput } from '../stock/stock-posting.js';
import { forbidden, invalidState } from './procurement-access.js';
import { lineAmounts, sumAmounts, toOrderDto, toOrderLineDto } from './procurement.mapper.js';
import {
  findOrder,
  listOrderLines,
  listRequestLines,
  lockRow,
  orderedByRequestLine,
  orderSelect,
  receivedByOrderLine,
  type OrderRow,
} from './procurement.repository.js';
import { loadSupplier } from './purchase-requests.service.js';

const D = (v: string | number | Prisma.Decimal) => new Prisma.Decimal(v);
const ZERO = D(0);

async function loadOrder(tx: TenantTx, ctx: TenantContext, id: string): Promise<OrderRow> {
  const row = await findOrder(tx, ctx.organizationId, id);
  if (!row) throw new NotFoundError('Purchase order not found.');
  return row;
}

async function lockOrder(tx: TenantTx, ctx: TenantContext, id: string): Promise<OrderRow> {
  await lockRow(tx, 'purchase_orders', ctx.organizationId, id);
  return loadOrder(tx, ctx, id);
}

async function orderDetail(
  tx: TenantTx,
  ctx: TenantContext,
  row: OrderRow,
): Promise<PurchaseOrderDetailDto> {
  const lines = await listOrderLines(tx, ctx.organizationId, row.id);
  const received = await receivedByOrderLine(
    tx,
    ctx.organizationId,
    lines.map((l) => l.id),
  );
  // Quantities on vendor bills that still count (Phase 7.5): shown to everyone who sees the
  // order; the bills themselves only with finance.bill.view.
  const billedRows = await tx.vendorBillLine.groupBy({
    by: ['orderLineId'],
    where: {
      organizationId: ctx.organizationId,
      orderLineId: { in: lines.map((l) => l.id) },
      bill: { status: { in: [...OPEN_BILL_STATUSES] } },
    },
    _sum: { quantity: true },
  });
  const billed = new Map(billedRows.map((b) => [b.orderLineId, b._sum.quantity ?? ZERO]));
  const bills = ctx.permissions.has('finance.bill.view')
    ? await tx.vendorBill.findMany({
        where: { organizationId: ctx.organizationId, purchaseOrderId: row.id },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          billNumber: true,
          supplierInvoiceNumber: true,
          status: true,
          total: true,
        },
      })
    : null;
  const approval = await approvalFor(tx, ctx, 'PURCHASE_ORDER', row.id);
  const receipts = await tx.stockDocument.findMany({
    where: { organizationId: ctx.organizationId, purchaseOrderId: row.id },
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      documentNumber: true,
      documentDate: true,
      deliveryNote: true,
      totalValue: true,
      requestedBy: { select: memberRefSelect },
    },
  });
  return {
    ...toOrderDto(row),
    lines: lines.map((l) => toOrderLineDto(l, received.get(l.id), billed.get(l.id))),
    approval,
    receipts: receipts.map((r) => ({
      id: r.id,
      documentNumber: r.documentNumber,
      documentDate: r.documentDate.toISOString().slice(0, 10),
      deliveryNote: r.deliveryNote,
      totalValue: r.totalValue?.toFixed(2) ?? null,
      receivedBy: toMemberRef(r.requestedBy),
    })),
    bills: bills ? bills.map((b) => ({ ...b, total: b.total.toFixed(2) })) : null,
  };
}

async function lockPending(tx: TenantTx, ctx: TenantContext, id: string): Promise<OrderRow> {
  const row = await lockOrder(tx, ctx, id);
  if (row.status !== 'PENDING_APPROVAL') {
    throw invalidState('Only a purchase order waiting for approval can change this way.');
  }
  return row;
}

/** What the approvals engine does when a purchase order is decided. */
export const purchaseOrderApprovalHandler: ApprovalHandler = {
  async onApproved(tx, ctx, orderId) {
    const row = await lockPending(tx, ctx, orderId);
    await tx.purchaseOrder.updateMany({
      where: { organizationId: ctx.organizationId, id: row.id },
      data: { status: 'APPROVED', decidedAt: new Date(), version: { increment: 1 } },
    });
    await writeAudit(tx, ctx, {
      action: 'purchase_order.approved',
      entityType: 'purchase_order',
      entityId: row.id,
      entityLabel: row.poNumber,
    });
  },
  async onRejected(tx, ctx, orderId, reason) {
    const row = await lockPending(tx, ctx, orderId);
    await tx.purchaseOrder.updateMany({
      where: { organizationId: ctx.organizationId, id: row.id },
      data: {
        status: 'REJECTED',
        decidedAt: new Date(),
        rejectionReason: reason,
        version: { increment: 1 },
      },
    });
    await writeAudit(tx, ctx, {
      action: 'purchase_order.rejected',
      entityType: 'purchase_order',
      entityId: row.id,
      entityLabel: row.poNumber,
      after: { reason },
    });
  },
};

export function createPurchaseOrdersService(prisma: PrismaClient) {
  async function setStatus(
    tx: TenantTx,
    ctx: TenantContext,
    row: OrderRow,
    data: Prisma.PurchaseOrderUpdateManyMutationInput,
  ) {
    await tx.purchaseOrder.updateMany({
      where: { organizationId: ctx.organizationId, id: row.id },
      data: { ...data, version: { increment: 1 } },
    });
  }

  return {
    async list(
      ctx: TenantContext,
      query: PurchaseListQuery & { vendorId?: string | undefined },
    ): Promise<{ items: PurchaseOrderDto[]; meta: CursorPageMeta }> {
      return withTenant(prisma, ctx, async (tx) => {
        const status = (PURCHASE_ORDER_STATUSES as readonly string[]).includes(query.status ?? '')
          ? (query.status as PurchaseOrderStatus)
          : undefined;
        const rows = await tx.purchaseOrder.findMany({
          where: {
            AND: [
              { organizationId: ctx.organizationId },
              status ? { status } : {},
              query.vendorId ? { vendorId: query.vendorId } : {},
              query.q ? { poNumber: { contains: query.q, mode: 'insensitive' } } : {},
              query.cursor ? { id: { lt: query.cursor } } : {},
            ],
          },
          orderBy: { id: 'desc' },
          take: query.pageSize + 1,
          select: orderSelect,
        });
        const page = toCursorPage(rows, query);
        return { items: page.items.map(toOrderDto), meta: page.meta };
      });
    },

    async get(ctx: TenantContext, id: string): Promise<PurchaseOrderDetailDto> {
      return withTenant(prisma, ctx, async (tx) =>
        orderDetail(tx, ctx, await loadOrder(tx, ctx, id)),
      );
    },

    /**
     * Raise an order from an approved request, optionally from one of its quotations.
     * The request row is locked so two orders cannot both take the same remaining quantity.
     */
    async create(ctx: TenantContext, input: PurchaseOrderInput): Promise<PurchaseOrderDetailDto> {
      return withTenant(prisma, ctx, async (tx) => {
        await lockRow(tx, 'purchase_requests', ctx.organizationId, input.requestId);
        const request = await tx.purchaseRequest.findFirst({
          where: { organizationId: ctx.organizationId, id: input.requestId },
          select: {
            id: true,
            requestNumber: true,
            status: true,
            warehouseId: true,
            projectId: true,
            warehouse: { select: { archivedAt: true } },
          },
        });
        if (!request) throw invalidField('requestId', 'Choose a purchase request');
        if (request.status !== 'APPROVED') {
          throw invalidState('Orders are raised from approved purchase requests only.');
        }
        if (request.warehouse.archivedAt) {
          throw invalidState(
            'The request’s store is archived; raise a new request for another store.',
          );
        }
        const vendor = await loadSupplier(tx, ctx, input.vendorId);

        let quoted: Map<string, unknown> | null = null;
        let quotationNumber: string | null = null;
        if (input.quotationId) {
          await lockRow(tx, 'vendor_quotations', ctx.organizationId, input.quotationId);
          const quotation = await tx.vendorQuotation.findFirst({
            where: { organizationId: ctx.organizationId, id: input.quotationId },
            select: {
              id: true,
              quotationNumber: true,
              status: true,
              requestId: true,
              vendorId: true,
              lines: { select: { requestLineId: true } },
            },
          });
          if (
            !quotation ||
            quotation.requestId !== request.id ||
            quotation.status === 'CANCELLED'
          ) {
            throw invalidField('quotationId', 'Choose a quotation of this request');
          }
          if (quotation.vendorId !== vendor.id) {
            throw invalidField('vendorId', 'The order goes to the supplier who quoted');
          }
          quoted = new Map(quotation.lines.map((l) => [l.requestLineId, true]));
          quotationNumber = quotation.quotationNumber;
          if (quotation.status === 'ACTIVE') {
            await tx.vendorQuotation.updateMany({
              where: { organizationId: ctx.organizationId, id: quotation.id },
              data: { status: 'ORDERED', version: { increment: 1 } },
            });
          }
        }

        const requestLines = await listRequestLines(tx, ctx.organizationId, request.id);
        const progress = await orderedByRequestLine(tx, ctx.organizationId, request.id);
        const lines = input.lines.map((l, i) => {
          const rl = requestLines.find((r) => r.id === l.requestLineId);
          if (!rl) throw invalidField(`lines[${i}].requestLineId`, 'Not an item of this request');
          if (quoted && !quoted.has(rl.id)) {
            throw invalidField(
              `lines[${i}].requestLineId`,
              'The supplier did not quote for this item',
            );
          }
          const remaining = rl.quantity.sub(progress.get(rl.id)?.ordered ?? ZERO);
          const quantity = D(l.quantity);
          if (quantity.gt(remaining)) {
            throw invalidField(
              `lines[${i}].quantity`,
              remaining.lte(0)
                ? 'Already fully ordered'
                : `At most ${remaining.toString()} ${rl.item.unit} is still to be ordered`,
            );
          }
          const rate = D(l.rate);
          const gstRate = D(l.gstRate);
          return { rl, quantity, rate, gstRate, ...lineAmounts(quantity, rate, gstRate) };
        });
        const totals = sumAmounts(lines);

        const today = todayIn(await loadOrgTimeZone(tx, ctx.organizationId));
        if (input.expectedDate && input.expectedDate < today) {
          throw invalidField('expectedDate', 'Cannot be in the past');
        }
        const id = uuidv7();
        const poNumber = formatSequence(
          'PO',
          await nextSequenceValue(tx, ctx.organizationId, 'purchase_order'),
        );
        await tx.purchaseOrder.create({
          data: {
            id,
            organizationId: ctx.organizationId,
            poNumber,
            status: 'PENDING_APPROVAL',
            vendorId: vendor.id,
            requestId: request.id,
            quotationId: input.quotationId ?? null,
            warehouseId: request.warehouseId,
            projectId: request.projectId,
            orderDate: dateOnly(today),
            expectedDate: input.expectedDate ? dateOnly(input.expectedDate) : null,
            paymentTerms: input.paymentTerms ?? null,
            notes: input.notes ?? null,
            ...totals,
            createdByMemberId: ctx.memberId,
          },
          select: { id: true },
        });
        await tx.purchaseOrderLine.createMany({
          data: lines.map((l, i) => ({
            id: uuidv7(),
            organizationId: ctx.organizationId,
            orderId: id,
            lineNo: i + 1,
            requestLineId: l.rl.id,
            itemId: l.rl.itemId,
            quantity: l.quantity,
            rate: l.rate,
            gstRate: l.gstRate,
            taxableValue: l.taxableValue,
            gstAmount: l.gstAmount,
          })),
        });
        await openApproval(tx, ctx, {
          entityType: 'PURCHASE_ORDER',
          entityId: id,
          entityLabel: poNumber,
          amount: totals.total,
          projectId: request.projectId,
        });
        await writeAudit(tx, ctx, {
          action: 'purchase_order.created',
          entityType: 'purchase_order',
          entityId: id,
          entityLabel: poNumber,
          after: {
            request: request.requestNumber,
            quotation: quotationNumber,
            vendor: `${vendor.vendorCode} ${vendor.name}`,
            taxableValue: totals.taxableValue.toFixed(2),
            gstAmount: totals.gstAmount.toFixed(2),
            total: totals.total.toFixed(2),
            lines: lines.map(
              (l) =>
                `${l.rl.item.name}: ${l.quantity.toString()} ${l.rl.item.unit} @ ${l.rate.toFixed(4)} + GST ${l.gstRate.toFixed(0)}%`,
            ),
          },
        });
        return orderDetail(tx, ctx, await loadOrder(tx, ctx, id));
      });
    },

    /** The person who raised it withdraws an order still waiting for approval. */
    async withdraw(
      ctx: TenantContext,
      id: string,
      input: ProcurementVersionInput,
    ): Promise<PurchaseOrderDetailDto> {
      return withTenant(prisma, ctx, async (tx) => {
        await loadOrder(tx, ctx, id);
        await cancelApproval(tx, ctx, 'PURCHASE_ORDER', id); // approval request first
        const row = await lockPending(tx, ctx, id);
        if (row.createdByMemberId !== ctx.memberId) {
          throw forbidden('Only the person who raised this order can withdraw it.');
        }
        if (row.version !== input.version) throw versionConflict();
        await setStatus(tx, ctx, row, {
          status: 'CANCELLED',
          closedReason: 'Withdrawn before approval',
        });
        await writeAudit(tx, ctx, {
          action: 'purchase_order.withdrawn',
          entityType: 'purchase_order',
          entityId: row.id,
          entityLabel: row.poNumber,
        });
        return orderDetail(tx, ctx, await loadOrder(tx, ctx, id));
      });
    },

    /** Record that the order went to the supplier (once). */
    async issue(
      ctx: TenantContext,
      id: string,
      input: ProcurementVersionInput,
    ): Promise<PurchaseOrderDetailDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const row = await lockOrder(tx, ctx, id);
        if (!['APPROVED', 'PARTIALLY_RECEIVED'].includes(row.status) || row.issuedAt) {
          throw invalidState('Only an approved order not yet sent can be marked as sent.');
        }
        if (row.version !== input.version) throw versionConflict();
        await setStatus(tx, ctx, row, { issuedAt: new Date() });
        await writeAudit(tx, ctx, {
          action: 'purchase_order.issued',
          entityType: 'purchase_order',
          entityId: row.id,
          entityLabel: row.poNumber,
        });
        return orderDetail(tx, ctx, await loadOrder(tx, ctx, id));
      });
    },

    /** Cancel an approved order before anything arrives. */
    async cancel(
      ctx: TenantContext,
      id: string,
      input: ProcurementReasonInput,
    ): Promise<PurchaseOrderDetailDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const row = await lockOrder(tx, ctx, id);
        if (row.status !== 'APPROVED') {
          throw invalidState(
            row.status === 'PARTIALLY_RECEIVED'
              ? 'Goods have arrived against this order; close it instead.'
              : 'Only an approved order with nothing received can be cancelled.',
          );
        }
        if (row.version !== input.version) throw versionConflict();
        await setStatus(tx, ctx, row, { status: 'CANCELLED', closedReason: input.reason });
        await writeAudit(tx, ctx, {
          action: 'purchase_order.cancelled',
          entityType: 'purchase_order',
          entityId: row.id,
          entityLabel: row.poNumber,
          after: { reason: input.reason },
        });
        return orderDetail(tx, ctx, await loadOrder(tx, ctx, id));
      });
    },

    /** Stop waiting for the rest of a partly received order (it can be ordered again). */
    async close(
      ctx: TenantContext,
      id: string,
      input: ProcurementReasonInput,
    ): Promise<PurchaseOrderDetailDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const row = await lockOrder(tx, ctx, id);
        if (row.status !== 'PARTIALLY_RECEIVED') {
          throw invalidState('Only a partly received order can be closed.');
        }
        if (row.version !== input.version) throw versionConflict();
        await setStatus(tx, ctx, row, { status: 'CLOSED', closedReason: input.reason });
        await writeAudit(tx, ctx, {
          action: 'purchase_order.closed',
          entityType: 'purchase_order',
          entityId: row.id,
          entityLabel: row.poNumber,
          after: { reason: input.reason },
        });
        return orderDetail(tx, ctx, await loadOrder(tx, ctx, id));
      });
    },

    /**
     * Goods receipt: accepted quantities go into the order's store at the order's rate
     * (excluding GST) as a RECEIPT stock document; rejected quantities are recorded only.
     * Lock order: the purchase order, then stock balances (planMoves).
     */
    async receive(
      ctx: TenantContext,
      id: string,
      input: GoodsReceiptInput,
    ): Promise<PurchaseOrderDetailDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const row = await lockOrder(tx, ctx, id);
        if (!['APPROVED', 'PARTIALLY_RECEIVED'].includes(row.status)) {
          throw invalidState('Goods can be received only against an approved, open order.');
        }
        const warehouse = await tx.warehouse.findFirst({
          where: { organizationId: ctx.organizationId, id: row.warehouseId },
          select: { id: true, code: true, archivedAt: true },
        });
        if (!warehouse || warehouse.archivedAt) {
          throw invalidState('The order’s store is archived; restore it to receive goods.');
        }
        const today = todayIn(await loadOrgTimeZone(tx, ctx.organizationId));
        if (input.documentDate > today)
          throw invalidField('documentDate', 'Cannot be in the future');
        const orderDate = row.orderDate.toISOString().slice(0, 10);
        if (input.documentDate < orderDate) {
          throw invalidField('documentDate', 'Cannot be before the order date');
        }

        const orderLines = await listOrderLines(tx, ctx.organizationId, row.id);
        const received = await receivedByOrderLine(
          tx,
          ctx.organizationId,
          orderLines.map((l) => l.id),
        );
        const lines = input.lines.map((l, i) => {
          const ol = orderLines.find((o) => o.id === l.orderLineId);
          if (!ol) throw invalidField(`lines[${i}].orderLineId`, 'Not a line of this order');
          const accepted = D(l.quantity);
          const rejected = D(l.rejectedQuantity ?? 0);
          const outstanding = ol.quantity.sub(received.get(ol.id)?.accepted ?? ZERO);
          if (accepted.gt(outstanding)) {
            throw invalidField(
              `lines[${i}].quantity`,
              `At most ${outstanding.toString()} ${ol.item.unit} is still to be received`,
            );
          }
          if (rejected.gt(ol.quantity)) {
            throw invalidField(`lines[${i}].rejectedQuantity`, 'More than was ordered');
          }
          return { ol, accepted, rejected, lineId: uuidv7(), index: i };
        });

        const names = {
          items: new Map(
            orderLines.map((l) => [l.itemId, { name: l.item.name, unit: l.item.unit }]),
          ),
          warehouses: new Map([[warehouse.id, { code: warehouse.code }]]),
        };
        const moves: MoveInput[] = lines
          .filter((l) => l.accepted.gt(0))
          .map((l) => ({
            lineId: l.lineId,
            lineIndex: l.index,
            warehouseId: warehouse.id,
            itemId: l.ol.itemId,
            type: 'RECEIPT',
            direction: 'IN',
            quantity: l.accepted,
            projectId: null,
            unitCost: l.ol.rate,
          }));
        const planned = await planMoves(tx, ctx.organizationId, moves, names);
        const totalValue = documentValue(planned, 'in');
        const plannedByLine = new Map(planned.map((p) => [p.lineId, p]));

        const documentId = uuidv7();
        const number = await nextSequenceValue(tx, ctx.organizationId, sequenceKey('RECEIPT'));
        const documentNumber = formatSequence(STOCK_DOCUMENT_PREFIX.RECEIPT, number);
        const now = new Date();
        await tx.stockDocument.create({
          data: {
            id: documentId,
            organizationId: ctx.organizationId,
            documentNumber,
            type: 'RECEIPT',
            status: 'POSTED',
            documentDate: dateOnly(input.documentDate),
            warehouseId: warehouse.id,
            projectId: row.projectId,
            notes: input.notes ?? null,
            totalValue,
            requestedByMemberId: ctx.memberId,
            postedAt: now,
            purchaseOrderId: row.id,
            deliveryNote: input.deliveryNote ?? null,
          },
          select: { id: true },
        });
        await tx.stockDocumentLine.createMany({
          data: lines.map((l, i) => {
            const p = plannedByLine.get(l.lineId);
            return {
              id: l.lineId,
              organizationId: ctx.organizationId,
              documentId,
              lineNo: i + 1,
              itemId: l.ol.itemId,
              quantity: l.accepted,
              direction: 'IN',
              unitCost: l.ol.rate,
              value: p?.value ?? ZERO,
              purchaseOrderLineId: l.ol.id,
              rejectedQuantity: l.rejected.gt(0) ? l.rejected : null,
            };
          }),
        });
        await writeMoves(tx, ctx, documentId, planned);

        // Fully received when every line has all its quantity accepted.
        const fully = orderLines.every((ol) => {
          const before = received.get(ol.id)?.accepted ?? ZERO;
          const now_ = lines.find((l) => l.ol.id === ol.id)?.accepted ?? ZERO;
          return before.add(now_).gte(ol.quantity);
        });
        // A receipt that only turned goods away leaves an untouched order APPROVED.
        const anyAccepted =
          [...received.values()].some((r) => r.accepted.gt(0)) ||
          lines.some((l) => l.accepted.gt(0));
        const status: PurchaseOrderStatus = fully
          ? 'RECEIVED'
          : anyAccepted
            ? 'PARTIALLY_RECEIVED'
            : row.status;
        if (status !== row.status) await setStatus(tx, ctx, row, { status });

        await writeAudit(tx, ctx, {
          action: 'goods.received',
          entityType: 'purchase_order',
          entityId: row.id,
          entityLabel: row.poNumber,
          after: {
            receipt: documentNumber,
            deliveryNote: input.deliveryNote ?? null,
            totalValue: totalValue.toFixed(2),
            status,
            lines: [
              ...auditLines(planned, names),
              ...lines
                .filter((l) => l.rejected.gt(0))
                .map(
                  (l) => `${l.ol.item.name}: rejected ${l.rejected.toString()} ${l.ol.item.unit}`,
                ),
            ],
          },
        });
        return orderDetail(tx, ctx, await loadOrder(tx, ctx, id));
      });
    },
  };
}

export type PurchaseOrdersService = ReturnType<typeof createPurchaseOrdersService>;
