import type {
  CursorPageMeta,
  InvoiceCancelInput,
  InvoiceCreateInput,
  InvoiceDto,
  InvoiceIssueInput,
  InvoiceListQuery,
  InvoiceSummaryDto,
} from '@buildora/shared';
import type { Prisma, PrismaClient } from '../../database/prisma.js';
import { withTenant, type TenantTx } from '../../database/tenant.js';
import { NotFoundError } from '../../shared/errors/app-error.js';
import { uuidv7 } from '../../shared/ids.js';
import { toCursorPage } from '../../shared/pagination.js';
import type { TenantContext } from '../../types/context.js';
import { writeAudit } from '../audit/audit.writer.js';
import { todayIn } from '../bookings/booking-pricing.js';
import { loadOrgTimeZone } from '../crm/crm-time.js';
import { versionConflict } from '../projects/projects.service.js';
import { formatSequence, nextSequenceValue } from '../sequences/document-sequence.js';
import { postEntry, reverseEntry, systemAccounts } from './ledger.js';
import {
  assertFinancePermission,
  assertSold,
  invalidField,
  invalidState,
  invoiceSummarySelect,
  lockBookingForFinance,
  lockRows,
  memberRef,
  money,
  projectsFilter,
  toDate,
  toInvoiceSummaryDto,
  toMember,
  ZERO,
} from './receivables-common.js';

export const INVOICE_SEQUENCE_KEY = 'invoice';
export const INVOICE_NUMBER_PREFIX = 'DN';

const invoiceSelect = {
  ...invoiceSummarySelect,
  bookingId: true,
  customerId: true,
  projectId: true,
  subtotal: true,
  gstAmount: true,
  notes: true,
  cancelReason: true,
  cancelledAt: true,
  version: true,
  createdBy: memberRef,
  issuedBy: memberRef,
  items: {
    select: {
      id: true,
      scheduleItemId: true,
      description: true,
      amount: true,
      gstAmount: true,
      paidAmount: true,
    },
    orderBy: { sortOrder: 'asc' },
  },
  allocations: {
    select: {
      amount: true,
      reversedAt: true,
      payment: { select: { id: true, paymentNumber: true } },
    },
    orderBy: { id: 'asc' },
  },
} satisfies Prisma.InvoiceSelect;

type InvoiceRow = Prisma.InvoiceGetPayload<{ select: typeof invoiceSelect }>;

function toInvoiceDto(r: InvoiceRow, today: string): InvoiceDto {
  return {
    ...toInvoiceSummaryDto(r, today),
    subtotal: money(r.subtotal),
    gstAmount: money(r.gstAmount),
    notes: r.notes,
    cancelReason: r.cancelReason,
    cancelledAt: r.cancelledAt?.toISOString() ?? null,
    items: r.items.map((i) => ({
      id: i.id,
      scheduleItemId: i.scheduleItemId,
      description: i.description,
      amount: money(i.amount),
      gstAmount: money(i.gstAmount),
      total: money(i.amount.plus(i.gstAmount)),
      paidAmount: money(i.paidAmount),
    })),
    allocations: r.allocations.map((a) => ({
      paymentId: a.payment.id,
      paymentNumber: a.payment.paymentNumber,
      amount: money(a.amount),
      reversed: a.reversedAt !== null,
    })),
    createdBy: toMember(r.createdBy),
    issuedBy: r.issuedBy ? toMember(r.issuedBy) : null,
    version: r.version,
  };
}

const label = (r: { invoiceNumber: string | null; booking: { bookingNumber: string } }) =>
  `${r.invoiceNumber ?? 'Draft demand'} · ${r.booking.bookingNumber}`;

/**
 * Lock an invoice for a change: its booking first, then the invoice (finance lock
 * order). Returns the invoice as stored.
 */
async function lockInvoice(
  tx: TenantTx,
  ctx: TenantContext,
  invoiceId: string,
  key: 'finance.invoice.issue' | 'finance.invoice.cancel',
): Promise<InvoiceRow> {
  const ref = await tx.invoice.findFirst({
    where: { id: invoiceId, organizationId: ctx.organizationId },
    select: { bookingId: true, projectId: true },
  });
  if (!ref) throw new NotFoundError('Demand not found.');
  assertFinancePermission(ctx, ref.projectId, key, 'Demand not found.');
  await lockBookingForFinance(tx, ctx, ref.bookingId);
  await lockRows(tx, 'invoices', ctx.organizationId, [invoiceId]);
  return tx.invoice.findFirstOrThrow({ where: { id: invoiceId }, select: invoiceSelect });
}

export function createInvoicesService(prisma: PrismaClient) {
  return {
    /** Newest first; demands of projects where the member may view demands. */
    async list(
      ctx: TenantContext,
      query: InvoiceListQuery,
    ): Promise<{ items: InvoiceSummaryDto[]; meta: CursorPageMeta }> {
      return withTenant(prisma, ctx, async (tx) => {
        const today = todayIn(await loadOrgTimeZone(tx, ctx.organizationId));
        const q = query.q;
        const rows = await tx.invoice.findMany({
          where: {
            organizationId: ctx.organizationId,
            AND: [
              projectsFilter(ctx, 'finance.invoice.view'),
              query.projectId ? { projectId: query.projectId } : {},
              query.bookingId ? { bookingId: query.bookingId } : {},
              query.customerId ? { customerId: query.customerId } : {},
              query.status?.length ? { status: { in: query.status } } : {},
              query.overdue
                ? { status: { in: ['ISSUED', 'PARTIALLY_PAID'] }, dueDate: { lt: toDate(today) } }
                : {},
              q
                ? {
                    OR: [
                      { invoiceNumber: { contains: q, mode: 'insensitive' } },
                      { booking: { bookingNumber: { contains: q, mode: 'insensitive' } } },
                      { customer: { fullName: { contains: q, mode: 'insensitive' } } },
                      { customer: { customerCode: { contains: q, mode: 'insensitive' } } },
                    ],
                  }
                : {},
              query.cursor ? { id: { lt: query.cursor } } : {},
            ],
          },
          select: invoiceSummarySelect,
          orderBy: { id: 'desc' },
          take: query.pageSize + 1,
        });
        const page = toCursorPage(rows, query);
        return { items: page.items.map((r) => toInvoiceSummaryDto(r, today)), meta: page.meta };
      });
    },

    async get(ctx: TenantContext, invoiceId: string): Promise<InvoiceDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const row = await tx.invoice.findFirst({
          where: { id: invoiceId, organizationId: ctx.organizationId },
          select: invoiceSelect,
        });
        if (!row) throw new NotFoundError('Demand not found.');
        assertFinancePermission(ctx, row.projectId, 'finance.invoice.view', 'Demand not found.');
        return toInvoiceDto(row, todayIn(await loadOrgTimeZone(tx, ctx.organizationId)));
      });
    },

    /**
     * Draft a demand for instalments of a sold booking. Each instalment must belong to
     * the booking, still be PENDING and not be on another (non-cancelled) demand; the
     * schedule rows are locked so two drafts cannot take the same instalment.
     */
    async create(ctx: TenantContext, input: InvoiceCreateInput): Promise<InvoiceDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const ref = await tx.booking.findFirst({
          where: { id: input.bookingId, organizationId: ctx.organizationId },
          select: { projectId: true },
        });
        if (!ref) throw invalidField('bookingId', 'Choose an existing booking');
        assertFinancePermission(ctx, ref.projectId, 'finance.invoice.create', 'Booking not found.');
        const booking = await lockBookingForFinance(tx, ctx, input.bookingId);
        assertSold(booking);
        const ids = [...new Set(input.scheduleItemIds)];
        if (ids.length !== input.scheduleItemIds.length) {
          throw invalidField('scheduleItemIds', 'Each instalment only once');
        }
        await lockRows(tx, 'booking_schedule_items', ctx.organizationId, ids);
        const items = await tx.bookingScheduleItem.findMany({
          where: { organizationId: ctx.organizationId, id: { in: ids } },
          select: {
            id: true,
            bookingId: true,
            label: true,
            amount: true,
            gstAmount: true,
            status: true,
            sortOrder: true,
            invoiceItems: { select: { invoice: { select: { status: true } } } },
          },
          orderBy: { sortOrder: 'asc' },
        });
        if (items.length !== ids.length || items.some((i) => i.bookingId !== booking.id)) {
          throw invalidField('scheduleItemIds', 'Choose instalments of this booking');
        }
        for (const item of items) {
          const onDemand = item.invoiceItems.some((ii) => ii.invoice.status !== 'CANCELLED');
          if (item.status !== 'PENDING' || onDemand) {
            throw invalidField('scheduleItemIds', `"${item.label}" is already demanded or settled`);
          }
        }
        const subtotal = items.reduce((s, i) => s.plus(i.amount), ZERO);
        const gstAmount = items.reduce((s, i) => s.plus(i.gstAmount), ZERO);
        const total = subtotal.plus(gstAmount);
        if (total.isZero())
          throw invalidField('scheduleItemIds', 'These instalments add up to nothing');
        const id = uuidv7();
        await tx.invoice.create({
          data: {
            id,
            organizationId: ctx.organizationId,
            bookingId: booking.id,
            customerId: booking.customerId,
            projectId: booking.projectId,
            status: 'DRAFT',
            dueDate: toDate(input.dueDate),
            subtotal,
            gstAmount,
            total,
            notes: input.notes,
            createdByMemberId: ctx.memberId,
          },
          select: { id: true },
        });
        await tx.invoiceItem.createMany({
          data: items.map((i, index) => ({
            id: uuidv7(),
            organizationId: ctx.organizationId,
            invoiceId: id,
            scheduleItemId: i.id,
            description: i.label,
            amount: i.amount,
            gstAmount: i.gstAmount,
            sortOrder: index + 1,
          })),
        });
        const row = await tx.invoice.findFirstOrThrow({ where: { id }, select: invoiceSelect });
        await writeAudit(tx, ctx, {
          action: 'invoice.created',
          entityType: 'invoice',
          entityId: id,
          entityLabel: label(row),
          after: {
            booking: booking.bookingNumber,
            instalments: items.map((i) => i.label),
            total: money(total),
            dueDate: input.dueDate,
          },
        });
        return toInvoiceDto(row, todayIn(await loadOrgTimeZone(tx, ctx.organizationId)));
      });
    },

    /**
     * Issue a draft: gapless DN number, instalments DEMANDED, and the receivable posted
     * (Dr Customer receivables total / Cr Customer advances subtotal + GST payable GST).
     */
    async issue(
      ctx: TenantContext,
      invoiceId: string,
      input: InvoiceIssueInput,
    ): Promise<InvoiceDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const invoice = await lockInvoice(tx, ctx, invoiceId, 'finance.invoice.issue');
        if (invoice.status !== 'DRAFT') throw invalidState('Only draft demands can be issued.');
        if (invoice.version !== input.version) throw versionConflict();
        const booking = await lockBookingForFinance(tx, ctx, invoice.bookingId);
        assertSold(booking);
        const today = todayIn(await loadOrgTimeZone(tx, ctx.organizationId));
        const issueDate = input.issueDate ?? today;
        if (issueDate > today) throw invalidField('issueDate', 'Cannot be in the future');

        const number = await nextSequenceValue(tx, ctx.organizationId, INVOICE_SEQUENCE_KEY);
        const invoiceNumber = formatSequence(INVOICE_NUMBER_PREFIX, number);
        const updated = await tx.invoice.updateMany({
          where: { id: invoice.id, organizationId: ctx.organizationId, version: input.version },
          data: {
            status: 'ISSUED',
            invoiceNumber,
            issueDate: toDate(issueDate),
            issuedByMemberId: ctx.memberId,
            version: { increment: 1 },
          },
        });
        if (updated.count === 0) throw versionConflict();
        const scheduleIds = invoice.items.flatMap((i) =>
          i.scheduleItemId ? [i.scheduleItemId] : [],
        );
        await lockRows(tx, 'booking_schedule_items', ctx.organizationId, scheduleIds);
        await tx.bookingScheduleItem.updateMany({
          where: { organizationId: ctx.organizationId, id: { in: scheduleIds }, status: 'PENDING' },
          data: { status: 'DEMANDED' },
        });
        const accounts = await systemAccounts(tx, ctx.organizationId);
        const tags = {
          projectId: invoice.projectId,
          customerId: invoice.customerId,
          bookingId: invoice.bookingId,
        };
        await postEntry(tx, ctx, {
          entryDate: issueDate,
          narration: `Demand ${invoiceNumber} · ${booking.bookingNumber}`,
          sourceType: 'INVOICE',
          sourceId: invoice.id,
          lines: [
            { accountId: accounts.CUSTOMER_RECEIVABLE, debit: invoice.total, ...tags },
            { accountId: accounts.CUSTOMER_ADVANCE, credit: invoice.subtotal, ...tags },
            { accountId: accounts.GST_OUTPUT, credit: invoice.gstAmount, ...tags },
          ],
        });
        const row = await tx.invoice.findFirstOrThrow({
          where: { id: invoice.id },
          select: invoiceSelect,
        });
        await writeAudit(tx, ctx, {
          action: 'invoice.issued',
          entityType: 'invoice',
          entityId: invoice.id,
          entityLabel: label(row),
          before: { status: 'DRAFT' },
          after: { status: 'ISSUED', invoiceNumber, issueDate, total: money(invoice.total) },
        });
        return toInvoiceDto(row, today);
      });
    },

    /**
     * Cancel a demand nothing was applied to. A draft simply closes; an issued demand's
     * posting is reversed (INVOICE_CANCEL) and its instalments become PENDING again.
     */
    async cancel(
      ctx: TenantContext,
      invoiceId: string,
      input: InvoiceCancelInput,
    ): Promise<InvoiceDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const invoice = await lockInvoice(tx, ctx, invoiceId, 'finance.invoice.cancel');
        if (invoice.status !== 'DRAFT' && invoice.status !== 'ISSUED') {
          throw invalidState(
            invoice.status === 'CANCELLED'
              ? 'This demand is already cancelled.'
              : 'Money has been applied to this demand; bounce or reverse the payment first.',
          );
        }
        if (invoice.version !== input.version) throw versionConflict();
        if (
          invoice.allocations.some((a) => a.reversedAt === null) ||
          !invoice.paidAmount.isZero()
        ) {
          throw invalidState(
            'Money has been applied to this demand; bounce or reverse the payment first.',
          );
        }
        const today = todayIn(await loadOrgTimeZone(tx, ctx.organizationId));
        const updated = await tx.invoice.updateMany({
          where: { id: invoice.id, organizationId: ctx.organizationId, version: input.version },
          data: {
            status: 'CANCELLED',
            cancelledAt: new Date(),
            cancelReason: input.reason,
            version: { increment: 1 },
          },
        });
        if (updated.count === 0) throw versionConflict();
        if (invoice.status === 'ISSUED') {
          const scheduleIds = invoice.items.flatMap((i) =>
            i.scheduleItemId ? [i.scheduleItemId] : [],
          );
          await lockRows(tx, 'booking_schedule_items', ctx.organizationId, scheduleIds);
          await tx.bookingScheduleItem.updateMany({
            where: {
              organizationId: ctx.organizationId,
              id: { in: scheduleIds },
              status: 'DEMANDED',
            },
            data: { status: 'PENDING' },
          });
          const entry = await tx.journalEntry.findFirst({
            where: {
              organizationId: ctx.organizationId,
              sourceType: 'INVOICE',
              sourceId: invoice.id,
              status: 'POSTED',
            },
            select: { id: true },
          });
          if (entry) {
            await reverseEntry(tx, ctx, entry.id, {
              entryDate: today,
              narration: `Demand ${invoice.invoiceNumber ?? ''} cancelled: ${input.reason}`,
              sourceType: 'INVOICE_CANCEL',
              sourceId: invoice.id,
            });
          }
        }
        const row = await tx.invoice.findFirstOrThrow({
          where: { id: invoice.id },
          select: invoiceSelect,
        });
        await writeAudit(tx, ctx, {
          action: 'invoice.cancelled',
          entityType: 'invoice',
          entityId: invoice.id,
          entityLabel: label(row),
          before: { status: invoice.status },
          after: { status: 'CANCELLED', reason: input.reason },
        });
        return toInvoiceDto(row, today);
      });
    },
  };
}

export type InvoicesService = ReturnType<typeof createInvoicesService>;
