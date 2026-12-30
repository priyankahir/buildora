import {
  BILL_STATUSES,
  PAYABLE_BILL_STATUSES,
  type BillStatus,
  type CursorPageMeta,
  type DirectBillInput,
  type PayablesListQuery,
  type PayablesReasonInput,
  type PayablesVersionInput,
  type PurchaseBillInput,
  type VendorBillDetailDto,
  type VendorBillDto,
} from '@buildora/shared';
import type { Prisma } from '../../database/prisma.js';
import { type PrismaClient } from '../../database/prisma.js';
import { withTenant, type TenantTx } from '../../database/tenant.js';
import { NotFoundError } from '../../shared/errors/app-error.js';
import { uuidv7 } from '../../shared/ids.js';
import { toCursorPage } from '../../shared/pagination.js';
import type { TenantContext } from '../../types/context.js';
import { approvalFor, cancelApproval, openApproval } from '../approvals/approval-engine.js';
import type { ApprovalHandler } from '../approvals/approvals.service.js';
import { writeAudit } from '../audit/audit.writer.js';
import { invalidField } from '../bookings/booking-common.js';
import { postEntry, reverseEntry, systemAccounts, type LedgerLine } from '../finance/ledger.js';
import { lineAmounts, sumAmounts } from '../procurement/procurement.mapper.js';
import {
  findOrder,
  listOrderLines,
  lockRow as lockProcurementRow,
  receivedByOrderLine,
} from '../procurement/procurement.repository.js';
import { versionConflict } from '../projects/projects.service.js';
import { formatSequence, nextSequenceValue } from '../sequences/document-sequence.js';
import { assertVendorNotArchived, loadVendor, vendorLabel } from '../vendors/vendor-access.js';
import {
  D,
  ZERO,
  dateOnly,
  forbidden,
  invalidState,
  nonZero,
  orgToday,
  signedLine,
} from './payables-common.js';
import { journalRef, tdsOn, toBillDto, toBillLineDto } from './payables.mapper.js';
import {
  billSelect,
  billedByOrderLine,
  findBill,
  heldByBill,
  listBillLines,
  lockRow,
  type BillRow,
} from './payables.repository.js';

type Dec = Prisma.Decimal;

/** Statuses a purchase order can be billed in (something may have been received). */
const BILLABLE_ORDER_STATUSES = ['APPROVED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED'];

async function loadBill(tx: TenantTx, ctx: TenantContext, id: string): Promise<BillRow> {
  const row = await findBill(tx, ctx.organizationId, id);
  if (!row) throw new NotFoundError('Vendor bill not found.');
  return row;
}

async function lockBill(tx: TenantTx, ctx: TenantContext, id: string): Promise<BillRow> {
  await lockRow(tx, 'vendor_bills', ctx.organizationId, id);
  return loadBill(tx, ctx, id);
}

async function lockPending(tx: TenantTx, ctx: TenantContext, id: string): Promise<BillRow> {
  const row = await lockBill(tx, ctx, id);
  if (row.status !== 'PENDING_APPROVAL') {
    throw invalidState('Only a bill waiting for approval can change this way.');
  }
  return row;
}

async function billDetail(
  tx: TenantTx,
  ctx: TenantContext,
  row: BillRow,
): Promise<VendorBillDetailDto> {
  const lines = await listBillLines(tx, ctx.organizationId, row.id);
  const held = await heldByBill(tx, ctx.organizationId, [row.id]);
  const approval = await approvalFor(tx, ctx, 'VENDOR_BILL', row.id);
  const allocations = await tx.vendorPaymentAllocation.findMany({
    where: { organizationId: ctx.organizationId, billId: row.id },
    orderBy: { id: 'asc' },
    select: {
      amount: true,
      payment: { select: { id: true, paymentNumber: true, status: true, paymentDate: true } },
    },
  });
  return {
    ...toBillDto(row, held.get(row.id)),
    lines: lines.map(toBillLineDto),
    notes: row.notes,
    approvalReason: row.approvalReason,
    approval,
    journal: journalRef(row.journalEntry),
    cancellationJournal: journalRef(row.cancellationJournal),
    rejectionReason: row.rejectionReason,
    cancelReason: row.cancelReason,
    payments: allocations.map((a) => ({
      id: a.payment.id,
      paymentNumber: a.payment.paymentNumber,
      status: a.payment.status,
      paymentDate: a.payment.paymentDate?.toISOString().slice(0, 10) ?? null,
      amount: a.amount.toFixed(2),
    })),
  };
}

interface PostingLine {
  taxableValue: Dec;
  gstAmount: Dec;
  /** Goods: the received value at the order rate (inventory); the rest is a price difference. */
  inventoryValue?: Dec;
  /** Direct bills: the expense account. */
  accountId?: string;
  description?: string | null;
}

/**
 * The bill's journal entry: Dr inventory / expense (± purchase price difference), Dr GST
 * input credit, Cr payable to the vendor (total − TDS), Cr TDS payable.
 */
async function postBill(
  tx: TenantTx,
  ctx: TenantContext,
  bill: {
    id: string;
    billNumber: string;
    vendorLabel: string;
    supplierInvoiceNumber: string;
    invoiceDate: string;
    projectId: string | null;
    gstAmount: Dec;
    tdsAmount: Dec;
    payableAmount: Dec;
    lines: PostingLine[];
  },
): Promise<string> {
  const accounts = await systemAccounts(tx, ctx.organizationId);
  const tag = { projectId: bill.projectId };
  const lines: LedgerLine[] = [];
  const inventory = bill.lines.reduce((s, l) => s.add(l.inventoryValue ?? ZERO), ZERO);
  const variance = bill.lines
    .filter((l) => l.inventoryValue)
    .reduce((s, l) => s.add(l.taxableValue.sub(l.inventoryValue ?? ZERO)), ZERO);
  if (inventory.gt(0)) {
    lines.push({
      accountId: accounts.MATERIALS_INVENTORY,
      debit: inventory,
      description: 'Goods received, at the order rate',
      ...tag,
    });
  }
  if (!variance.isZero()) {
    lines.push(
      signedLine(accounts.PURCHASE_PRICE_VARIANCE, variance, {
        description: 'Invoiced rate differs from the order rate',
        ...tag,
      }),
    );
  }
  const byAccount = new Map<string, Dec>();
  for (const l of bill.lines.filter((x) => x.accountId)) {
    const id = l.accountId as string;
    byAccount.set(id, (byAccount.get(id) ?? ZERO).add(l.taxableValue));
  }
  for (const [accountId, value] of byAccount) {
    lines.push({ accountId, debit: value, description: bill.supplierInvoiceNumber, ...tag });
  }
  lines.push(
    {
      accountId: accounts.GST_INPUT,
      debit: bill.gstAmount,
      description: 'GST on the bill',
      ...tag,
    },
    {
      accountId: accounts.VENDOR_PAYABLE,
      credit: bill.payableAmount,
      description: bill.vendorLabel,
      ...tag,
    },
    {
      accountId: accounts.TDS_PAYABLE,
      credit: bill.tdsAmount,
      description: 'TDS deducted',
      ...tag,
    },
  );
  return postEntry(tx, ctx, {
    entryDate: bill.invoiceDate,
    narration: `${bill.billNumber} · ${bill.vendorLabel} invoice ${bill.supplierInvoiceNumber}`,
    sourceType: 'VENDOR_BILL',
    sourceId: bill.id,
    lines: nonZero(lines),
  });
}

/** Rebuild the posting of a stored bill (approval of a bill that waited). */
async function postStoredBill(tx: TenantTx, ctx: TenantContext, row: BillRow): Promise<string> {
  const lines = await tx.vendorBillLine.findMany({
    where: { organizationId: ctx.organizationId, billId: row.id },
    select: {
      quantity: true,
      taxableValue: true,
      gstAmount: true,
      accountId: true,
      description: true,
      orderLine: { select: { rate: true } },
    },
  });
  return postBill(tx, ctx, {
    id: row.id,
    billNumber: row.billNumber,
    vendorLabel: vendorLabel(row.vendor),
    supplierInvoiceNumber: row.supplierInvoiceNumber,
    invoiceDate: row.invoiceDate.toISOString().slice(0, 10),
    projectId: row.projectId,
    gstAmount: row.gstAmount,
    tdsAmount: row.tdsAmount,
    payableAmount: row.payableAmount,
    lines: lines.map((l) => ({
      taxableValue: l.taxableValue,
      gstAmount: l.gstAmount,
      ...(l.orderLine && l.quantity
        ? { inventoryValue: lineAmounts(l.quantity, l.orderLine.rate, ZERO).taxableValue }
        : { accountId: l.accountId ?? undefined, description: l.description }),
    })),
  });
}

/** What the approvals engine does when a bill that differs from its order is decided. */
export const vendorBillApprovalHandler: ApprovalHandler = {
  async onApproved(tx, ctx, billId) {
    const row = await lockPending(tx, ctx, billId);
    const journalEntryId = await postStoredBill(tx, ctx, row);
    await tx.vendorBill.updateMany({
      where: { organizationId: ctx.organizationId, id: row.id },
      data: { status: 'POSTED', journalEntryId, decidedAt: new Date(), version: { increment: 1 } },
    });
    await writeAudit(tx, ctx, {
      action: 'vendor_bill.posted',
      entityType: 'vendor_bill',
      entityId: row.id,
      entityLabel: row.billNumber,
      after: { approved: true, payable: row.payableAmount.toFixed(2) },
    });
  },
  async onRejected(tx, ctx, billId, reason) {
    const row = await lockPending(tx, ctx, billId);
    await tx.vendorBill.updateMany({
      where: { organizationId: ctx.organizationId, id: row.id },
      data: {
        status: 'REJECTED',
        rejectionReason: reason,
        decidedAt: new Date(),
        version: { increment: 1 },
      },
    });
    await writeAudit(tx, ctx, {
      action: 'vendor_bill.rejected',
      entityType: 'vendor_bill',
      entityId: row.id,
      entityLabel: row.billNumber,
      after: { reason },
    });
  },
};

/** The supplier's invoice number is entered once per vendor (cancelled/rejected bills aside). */
async function assertNewSupplierInvoice(
  tx: TenantTx,
  ctx: TenantContext,
  vendorId: string,
  number: string,
): Promise<void> {
  const existing = await tx.vendorBill.findFirst({
    where: {
      organizationId: ctx.organizationId,
      vendorId,
      supplierInvoiceNumber: { equals: number, mode: 'insensitive' },
      status: { notIn: ['REJECTED', 'CANCELLED'] },
    },
    select: { billNumber: true },
  });
  if (existing) {
    throw invalidField(
      'supplierInvoiceNumber',
      `Already entered as ${existing.billNumber} for this vendor`,
    );
  }
}

async function assertInvoiceDate(tx: TenantTx, ctx: TenantContext, invoiceDate: string) {
  if (invoiceDate > (await orgToday(tx, ctx.organizationId))) {
    throw invalidField('invoiceDate', 'Cannot be in the future');
  }
}

function tdsOf(input: { tdsSection: string | null; tdsRate: string }, taxableValue: Dec) {
  const rate = input.tdsSection ? D(input.tdsRate) : ZERO;
  return { tdsSection: input.tdsSection, tdsRate: rate, tdsAmount: tdsOn(taxableValue, rate) };
}

export function createVendorBillsService(prisma: PrismaClient) {
  /** Store a new bill: posted at once when matched, otherwise waiting for approval. */
  async function storeBill(
    tx: TenantTx,
    ctx: TenantContext,
    bill: {
      kind: 'PURCHASE_ORDER' | 'DIRECT';
      vendor: { id: string; vendorCode: string; name: string };
      purchaseOrder: { id: string; poNumber: string } | null;
      projectId: string | null;
      header: PurchaseBillInput | DirectBillInput;
      lines: (PostingLine & {
        orderLineId?: string;
        itemId?: string;
        quantity?: Dec;
        rate?: Dec;
        gstRate: Dec;
        auditText: string;
      })[];
      approvalReason: string | null;
    },
  ): Promise<string> {
    const totals = sumAmounts(bill.lines);
    if (totals.total.lte(0)) throw invalidField('lines', 'The bill total must be more than 0');
    const tds = tdsOf(bill.header, totals.taxableValue);
    const payableAmount = totals.total.sub(tds.tdsAmount);
    const id = uuidv7();
    const billNumber = formatSequence(
      'BILL',
      await nextSequenceValue(tx, ctx.organizationId, 'vendor_bill'),
    );
    const label = vendorLabel(bill.vendor);
    const journalEntryId = bill.approvalReason
      ? null
      : await postBill(tx, ctx, {
          id,
          billNumber,
          vendorLabel: label,
          supplierInvoiceNumber: bill.header.supplierInvoiceNumber,
          invoiceDate: bill.header.invoiceDate,
          projectId: bill.projectId,
          gstAmount: totals.gstAmount,
          tdsAmount: tds.tdsAmount,
          payableAmount,
          lines: bill.lines,
        });
    await tx.vendorBill.create({
      data: {
        id,
        organizationId: ctx.organizationId,
        billNumber,
        kind: bill.kind,
        status: journalEntryId ? 'POSTED' : 'PENDING_APPROVAL',
        vendorId: bill.vendor.id,
        supplierInvoiceNumber: bill.header.supplierInvoiceNumber,
        invoiceDate: dateOnly(bill.header.invoiceDate),
        dueDate: bill.header.dueDate ? dateOnly(bill.header.dueDate) : null,
        purchaseOrderId: bill.purchaseOrder?.id ?? null,
        projectId: bill.projectId,
        taxableValue: totals.taxableValue,
        gstAmount: totals.gstAmount,
        total: totals.total,
        ...tds,
        payableAmount,
        approvalReason: bill.approvalReason,
        notes: bill.header.notes ?? null,
        journalEntryId,
        createdByMemberId: ctx.memberId,
        decidedAt: journalEntryId ? new Date() : null,
      },
      select: { id: true },
    });
    await tx.vendorBillLine.createMany({
      data: bill.lines.map((l, i) => ({
        id: uuidv7(),
        organizationId: ctx.organizationId,
        billId: id,
        lineNo: i + 1,
        orderLineId: l.orderLineId ?? null,
        itemId: l.itemId ?? null,
        description: l.description ?? null,
        accountId: l.accountId ?? null,
        quantity: l.quantity ?? null,
        rate: l.rate ?? null,
        gstRate: l.gstRate,
        taxableValue: l.taxableValue,
        gstAmount: l.gstAmount,
      })),
    });
    if (!journalEntryId) {
      await openApproval(tx, ctx, {
        entityType: 'VENDOR_BILL',
        entityId: id,
        entityLabel: `${billNumber} · ${bill.vendor.name}`,
        amount: totals.total,
        projectId: bill.projectId,
      });
    }
    await writeAudit(tx, ctx, {
      action: 'vendor_bill.created',
      entityType: 'vendor_bill',
      entityId: id,
      entityLabel: billNumber,
      after: {
        vendor: label,
        purchaseOrder: bill.purchaseOrder?.poNumber ?? null,
        supplierInvoice: bill.header.supplierInvoiceNumber,
        invoiceDate: bill.header.invoiceDate,
        taxableValue: totals.taxableValue.toFixed(2),
        gstAmount: totals.gstAmount.toFixed(2),
        tds: tds.tdsSection
          ? `${tds.tdsSection} ${tds.tdsRate.toFixed(2)}% = ${tds.tdsAmount.toFixed(2)}`
          : null,
        payable: payableAmount.toFixed(2),
        status: journalEntryId ? 'POSTED' : 'PENDING_APPROVAL',
        approvalReason: bill.approvalReason,
        lines: bill.lines.map((l) => l.auditText),
      },
    });
    return id;
  }

  return {
    async list(
      ctx: TenantContext,
      query: PayablesListQuery & { purchaseOrderId?: string | undefined },
    ): Promise<{ items: VendorBillDto[]; meta: CursorPageMeta }> {
      return withTenant(prisma, ctx, async (tx) => {
        // PAYABLE = posted bills with something left to pay (the payment dialog's list).
        const statusFilter: Prisma.VendorBillWhereInput =
          query.status === 'PAYABLE'
            ? { status: { in: [...PAYABLE_BILL_STATUSES] } }
            : (BILL_STATUSES as readonly string[]).includes(query.status ?? '')
              ? { status: query.status as BillStatus }
              : {};
        const q = query.q;
        const rows = await tx.vendorBill.findMany({
          where: {
            AND: [
              { organizationId: ctx.organizationId },
              statusFilter,
              query.vendorId ? { vendorId: query.vendorId } : {},
              query.purchaseOrderId ? { purchaseOrderId: query.purchaseOrderId } : {},
              q
                ? {
                    OR: [
                      { billNumber: { contains: q, mode: 'insensitive' } },
                      { supplierInvoiceNumber: { contains: q, mode: 'insensitive' } },
                    ],
                  }
                : {},
              query.cursor ? { id: { lt: query.cursor } } : {},
            ],
          },
          orderBy: { id: 'desc' },
          take: query.pageSize + 1,
          select: billSelect,
        });
        const page = toCursorPage(rows, query);
        const held = await heldByBill(
          tx,
          ctx.organizationId,
          page.items.map((r) => r.id),
        );
        return { items: page.items.map((r) => toBillDto(r, held.get(r.id))), meta: page.meta };
      });
    },

    async get(ctx: TenantContext, id: string): Promise<VendorBillDetailDto> {
      return withTenant(prisma, ctx, async (tx) =>
        billDetail(tx, ctx, await loadBill(tx, ctx, id)),
      );
    },

    /**
     * A bill against a purchase order (three-way match): each line bills at most what was
     * received and not billed yet. At the order's rate and GST it posts at once; otherwise it
     * waits for approval. The order row is locked so two bills cannot bill the same goods.
     */
    async createForOrder(
      ctx: TenantContext,
      input: PurchaseBillInput,
    ): Promise<VendorBillDetailDto> {
      return withTenant(prisma, ctx, async (tx) => {
        await lockProcurementRow(tx, 'purchase_orders', ctx.organizationId, input.purchaseOrderId);
        const order = await findOrder(tx, ctx.organizationId, input.purchaseOrderId);
        if (!order) throw invalidField('purchaseOrderId', 'Choose a purchase order');
        if (!BILLABLE_ORDER_STATUSES.includes(order.status)) {
          throw invalidState('Only an approved purchase order can be billed.');
        }
        await assertInvoiceDate(tx, ctx, input.invoiceDate);
        await assertNewSupplierInvoice(tx, ctx, order.vendor.id, input.supplierInvoiceNumber);

        const orderLines = await listOrderLines(tx, ctx.organizationId, order.id);
        const ids = orderLines.map((l) => l.id);
        const received = await receivedByOrderLine(tx, ctx.organizationId, ids);
        const billed = await billedByOrderLine(tx, ctx.organizationId, ids);
        const reasons = new Set<string>();
        const lines = input.lines.map((l, i) => {
          const ol = orderLines.find((o) => o.id === l.orderLineId);
          if (!ol) throw invalidField(`lines[${i}].orderLineId`, 'Not a line of this order');
          const billable = (received.get(ol.id)?.accepted ?? ZERO).sub(billed.get(ol.id) ?? ZERO);
          const quantity = D(l.quantity);
          if (quantity.gt(billable)) {
            throw invalidField(
              `lines[${i}].quantity`,
              billable.lte(0)
                ? 'Nothing received is left to bill'
                : `At most ${billable.toString()} ${ol.item.unit} received is not billed yet`,
            );
          }
          const rate = D(l.rate);
          const gstRate = D(l.gstRate);
          if (!rate.eq(ol.rate)) reasons.add('The invoiced rate differs from the order');
          if (!gstRate.eq(ol.gstRate)) reasons.add('The GST rate differs from the order');
          const amounts = lineAmounts(quantity, rate, gstRate);
          return {
            orderLineId: ol.id,
            itemId: ol.itemId,
            quantity,
            rate,
            gstRate,
            ...amounts,
            inventoryValue: lineAmounts(quantity, ol.rate, ZERO).taxableValue,
            auditText: `${ol.item.name}: ${quantity.toString()} ${ol.item.unit} @ ${rate.toFixed(4)} + GST ${gstRate.toFixed(0)}% (order ${ol.rate.toFixed(4)})`,
          };
        });
        const id = await storeBill(tx, ctx, {
          kind: 'PURCHASE_ORDER',
          vendor: order.vendor,
          purchaseOrder: { id: order.id, poNumber: order.poNumber },
          projectId: order.projectId,
          header: input,
          lines,
          approvalReason: reasons.size > 0 ? [...reasons].join('; ') : null,
        });
        return billDetail(tx, ctx, await loadBill(tx, ctx, id));
      });
    },

    /** A bill without an order (services, rent, utilities): expense accounts, always approved. */
    async createDirect(ctx: TenantContext, input: DirectBillInput): Promise<VendorBillDetailDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const vendor = await loadVendor(tx, ctx, input.vendorId);
        assertVendorNotArchived(vendor);
        await assertInvoiceDate(tx, ctx, input.invoiceDate);
        await assertNewSupplierInvoice(tx, ctx, vendor.id, input.supplierInvoiceNumber);
        if (input.projectId) {
          const project = await tx.project.findFirst({
            where: { organizationId: ctx.organizationId, id: input.projectId },
            select: { id: true },
          });
          if (!project) throw invalidField('projectId', 'Choose an existing project');
        }
        const accountIds = [...new Set(input.lines.map((l) => l.accountId))];
        const accounts = await tx.account.findMany({
          where: { organizationId: ctx.organizationId, id: { in: accountIds } },
          select: { id: true, code: true, name: true, type: true, isActive: true },
        });
        const lines = input.lines.map((l, i) => {
          const account = accounts.find((a) => a.id === l.accountId);
          if (!account || account.type !== 'EXPENSE' || !account.isActive) {
            throw invalidField(`lines[${i}].accountId`, 'Choose an active expense account');
          }
          const gstRate = D(l.gstRate);
          const amounts = lineAmounts(D(1), D(l.amount), gstRate);
          return {
            accountId: account.id,
            description: l.description,
            gstRate,
            ...amounts,
            auditText: `${l.description}: ${amounts.taxableValue.toFixed(2)} + GST ${gstRate.toFixed(0)}% → ${account.code} ${account.name}`,
          };
        });
        const id = await storeBill(tx, ctx, {
          kind: 'DIRECT',
          vendor,
          purchaseOrder: null,
          projectId: input.projectId ?? null,
          header: input,
          lines,
          approvalReason: 'Bill without a purchase order',
        });
        return billDetail(tx, ctx, await loadBill(tx, ctx, id));
      });
    },

    /** The person who entered it withdraws a bill still waiting for approval. */
    async withdraw(
      ctx: TenantContext,
      id: string,
      input: PayablesVersionInput,
    ): Promise<VendorBillDetailDto> {
      return withTenant(prisma, ctx, async (tx) => {
        await loadBill(tx, ctx, id);
        await cancelApproval(tx, ctx, 'VENDOR_BILL', id); // approval request first
        const row = await lockPending(tx, ctx, id);
        if (row.createdByMemberId !== ctx.memberId) {
          throw forbidden('Only the person who entered this bill can withdraw it.');
        }
        if (row.version !== input.version) throw versionConflict();
        await tx.vendorBill.updateMany({
          where: { organizationId: ctx.organizationId, id: row.id },
          data: {
            status: 'CANCELLED',
            cancelReason: 'Withdrawn before approval',
            cancelledByMemberId: ctx.memberId,
            version: { increment: 1 },
          },
        });
        await writeAudit(tx, ctx, {
          action: 'vendor_bill.withdrawn',
          entityType: 'vendor_bill',
          entityId: row.id,
          entityLabel: row.billNumber,
        });
        return billDetail(tx, ctx, await loadBill(tx, ctx, id));
      });
    },

    /** Cancel a posted, unpaid bill with a reversing entry (the goods become billable again). */
    async cancel(
      ctx: TenantContext,
      id: string,
      input: PayablesReasonInput,
    ): Promise<VendorBillDetailDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const row = await lockBill(tx, ctx, id);
        if (row.status !== 'POSTED') {
          throw invalidState(
            ['PARTIALLY_PAID', 'PAID'].includes(row.status)
              ? 'Payments were made against this bill; reverse them first.'
              : 'Only a posted, unpaid bill can be cancelled.',
          );
        }
        const held = await heldByBill(tx, ctx.organizationId, [row.id]);
        if ((held.get(row.id) ?? ZERO).gt(0)) {
          throw invalidState(
            'A payment for this bill is being prepared; cancel that payment first.',
          );
        }
        if (row.version !== input.version) throw versionConflict();
        if (!row.journalEntryId) throw invalidState('This bill has no ledger entry.');
        const today = await orgToday(tx, ctx.organizationId);
        const cancellationJournalEntryId = await reverseEntry(tx, ctx, row.journalEntryId, {
          entryDate: today,
          narration: `${row.billNumber} cancelled: ${input.reason}`,
          sourceType: 'VENDOR_BILL_CANCEL',
          sourceId: row.id,
        });
        await tx.vendorBill.updateMany({
          where: { organizationId: ctx.organizationId, id: row.id },
          data: {
            status: 'CANCELLED',
            cancelReason: input.reason,
            cancelledByMemberId: ctx.memberId,
            cancellationJournalEntryId,
            version: { increment: 1 },
          },
        });
        await writeAudit(tx, ctx, {
          action: 'vendor_bill.cancelled',
          entityType: 'vendor_bill',
          entityId: row.id,
          entityLabel: row.billNumber,
          after: { reason: input.reason },
        });
        return billDetail(tx, ctx, await loadBill(tx, ctx, id));
      });
    },
  };
}

export type VendorBillsService = ReturnType<typeof createVendorBillsService>;
