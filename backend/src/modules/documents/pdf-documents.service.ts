import {
  BOOKING_LABELS,
  ErrorCode,
  FINANCE_LABELS,
  floorLabel,
  LABELS,
  SOLD_BOOKING_STATUSES,
  STOCK_UNIT_SHORT,
  type BookingStatus,
  type ReceiptCopyType,
  type ReceiptEmailInput,
  type ReceiptPrintChannel,
  type StockUnit,
} from '@buildora/shared';
import type { Prisma, PrismaClient } from '../../database/prisma.js';
import { withTenant, type TenantTx } from '../../database/tenant.js';
import { AppError, NotFoundError } from '../../shared/errors/app-error.js';
import type { TenantContext } from '../../types/context.js';
import { writeAudit } from '../audit/audit.writer.js';
import { assertBookingPermission, expireDueHolds } from '../bookings/booking-common.js';
import type { EmailService } from '../email/email.service.js';
import { receiptMessage } from '../email/templates.js';
import { assertFinancePermission, day, money } from '../finance/receivables-common.js';
import { inr, joinParts, type Letterhead } from './pdf/layout.js';
import type { TDocumentDefinitions } from 'pdfmake/interfaces.js';
import { renderPdf } from './pdf/pdf-engine.js';
import {
  allotmentLetterDocument,
  bookingFormDocument,
  purchaseOrderDocument,
  demandLetterDocument,
  receiptDocument,
  type BookingDocData,
  type PartyData,
  type UnitData,
} from './pdf/templates.js';
import type { FileStorage } from './storage/index.js';

/**
 * Generated PDFs (Phase 6.5): receipts, demand letters, allotment letters and booking
 * forms. They are built on request from the records (always regenerable, never stored),
 * after the same permission checks as the record itself:
 * - receipt → `finance.payment.view` in the payment's project (emailing: `finance.receipt.issue`);
 * - demand letter → `finance.invoice.view` in the demand's project;
 * - allotment letter / booking form → `booking.view` in the booking's project.
 * Customer phone, email and address are printed only for members holding `customer.view`.
 *
 * Every receipt copy is logged (receipt_prints): the first ever is the ORIGINAL, later ones
 * say DUPLICATE. The copy is recorded and the PDF rendered in ONE transaction, so a failed
 * render never "uses up" the original.
 */

export interface PdfFile {
  fileName: string;
  body: Buffer;
}

const ALLOTMENT_STATUSES: readonly BookingStatus[] = SOLD_BOOKING_STATUSES;
const LETTER_INVOICE_STATUSES = ['ISSUED', 'PARTIALLY_PAID', 'PAID'] as const;
const LOGO_TYPES = new Set(['image/png', 'image/jpeg']);

const invalidState = (message: string) => new AppError(ErrorCode.INVALID_STATE, message);

/** File names are server-made from record numbers (A–Z, 0–9, dash): safe in headers. */
const pdfName = (base: string) => `${base.replace(/[^A-Za-z0-9-]/g, '-')}.pdf`;

/** A non-null calendar date column as YYYY-MM-DD. */
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

const decimalText = (v: Prisma.Decimal | null) => (v === null ? null : v.toString());

/**
 * Renders a document; if it fails while a logo is embedded (an image that passed the
 * signature check but cannot be decoded), renders it again without the logo, so one bad
 * upload never blocks every receipt and letter.
 */
async function renderWithLetterhead<T extends { letterhead: Letterhead }>(
  build: (data: T) => TDocumentDefinitions,
  data: T,
): Promise<Buffer> {
  try {
    return await renderPdf(build(data));
  } catch (err) {
    if (!data.letterhead.logoDataUrl) throw err;
    return renderPdf(build({ ...data, letterhead: { ...data.letterhead, logoDataUrl: null } }));
  }
}

// ─── Loading ─────────────────────────────────────────────────────────────────────

const unitSelect = {
  unitNumber: true,
  unitType: true,
  configuration: true,
  carpetArea: true,
  builtUpArea: true,
  superBuiltUpArea: true,
  plotArea: true,
  areaUnit: true,
  facing: true,
  building: {
    select: {
      name: true,
      project: {
        select: {
          name: true,
          code: true,
          reraNumber: true,
          addressLine: true,
          city: true,
          state: true,
          pincode: true,
        },
      },
    },
  },
  floor: { select: { level: true } },
} satisfies Prisma.PropertyUnitSelect;

type UnitRow = Prisma.PropertyUnitGetPayload<{ select: typeof unitSelect }>;

function toUnitData(u: UnitRow): UnitData {
  const area = (v: Prisma.Decimal | null) =>
    v === null ? null : `${v.toString()} ${LABELS.areaUnit[u.areaUnit]}`;
  const p = u.building.project;
  return {
    projectName: p.name,
    projectCode: p.code,
    projectReraNumber: p.reraNumber,
    projectAddress: joinParts([p.addressLine, p.city, p.state, p.pincode]) || null,
    buildingName: u.building.name,
    unitNumber: u.unitNumber,
    floorLabel: floorLabel(u.floor.level),
    unitType: LABELS.unitType[u.unitType],
    configuration: u.configuration,
    carpetArea: area(u.carpetArea),
    builtUpArea: area(u.builtUpArea),
    superBuiltUpArea: area(u.superBuiltUpArea),
    plotArea: area(u.plotArea),
    facing: u.facing ? LABELS.facing[u.facing] : null,
  };
}

const customerSelect = {
  customerCode: true,
  fullName: true,
  phone: true,
  email: true,
  addressLine: true,
  city: true,
  state: true,
  pincode: true,
} satisfies Prisma.CustomerSelect;

type CustomerRow = Prisma.CustomerGetPayload<{ select: typeof customerSelect }>;

/** Contact details only for members who may see customers (docs/SECURITY.md §5). */
function toParty(ctx: TenantContext, c: CustomerRow): PartyData {
  const contact = ctx.permissions.has('customer.view');
  return {
    name: c.fullName,
    code: c.customerCode,
    phone: contact ? c.phone : null,
    email: contact ? c.email : null,
    address: contact
      ? joinParts([c.addressLine, c.city, c.state, c.pincode ? `PIN ${c.pincode}` : null]) || null
      : null,
  };
}

interface LetterheadRow {
  letterhead: Omit<Letterhead, 'logoDataUrl'>;
  logo: { storageKey: string; contentType: string } | null;
}

async function loadLetterheadRow(tx: TenantTx, organizationId: string): Promise<LetterheadRow> {
  const org = await tx.organization.findFirst({
    where: { id: organizationId },
    select: {
      name: true,
      legalName: true,
      gstin: true,
      profile: {
        select: {
          addressLine: true,
          city: true,
          state: true,
          pincode: true,
          phone: true,
          email: true,
          website: true,
          reraNumber: true,
          bankAccountName: true,
          bankName: true,
          bankAccountNumber: true,
          bankIfsc: true,
          bankBranch: true,
          letterFooter: true,
          logo: {
            select: { storageKey: true, contentType: true, status: true, deletedAt: true },
          },
        },
      },
    },
  });
  if (!org) throw new NotFoundError('Organization not found.');
  const p = org.profile;
  const logo =
    p?.logo &&
    p.logo.status === 'AVAILABLE' &&
    !p.logo.deletedAt &&
    LOGO_TYPES.has(p.logo.contentType)
      ? { storageKey: p.logo.storageKey, contentType: p.logo.contentType }
      : null;
  return {
    letterhead: {
      name: org.name,
      legalName: org.legalName,
      gstin: org.gstin,
      addressLine: p?.addressLine ?? null,
      city: p?.city ?? null,
      state: p?.state ?? null,
      pincode: p?.pincode ?? null,
      phone: p?.phone ?? null,
      email: p?.email ?? null,
      website: p?.website ?? null,
      reraNumber: p?.reraNumber ?? null,
      bankAccountName: p?.bankAccountName ?? null,
      bankName: p?.bankName ?? null,
      bankAccountNumber: p?.bankAccountNumber ?? null,
      bankIfsc: p?.bankIfsc ?? null,
      bankBranch: p?.bankBranch ?? null,
      letterFooter: p?.letterFooter ?? null,
    },
    logo,
  };
}

// ─── Service ─────────────────────────────────────────────────────────────────────

export interface PdfDocumentsDeps {
  prisma: PrismaClient;
  storage: FileStorage;
  email: EmailService;
}

export function createPdfDocumentsService({ prisma, storage, email }: PdfDocumentsDeps) {
  /** The letterhead with the logo bytes (read from private storage, outside any transaction). */
  async function letterheadOf(row: LetterheadRow): Promise<Letterhead> {
    let logoDataUrl: string | null = null;
    if (row.logo) {
      const bytes = await storage.read(row.logo.storageKey);
      if (bytes) logoDataUrl = `data:${row.logo.contentType};base64,${bytes.toString('base64')}`;
    }
    return { ...row.letterhead, logoDataUrl };
  }

  async function loadLetterhead(ctx: TenantContext): Promise<Letterhead> {
    const row = await withTenant(prisma, ctx, (tx) => loadLetterheadRow(tx, ctx.organizationId));
    return letterheadOf(row);
  }

  /**
   * Records one receipt copy and renders it, in one transaction. The permission and state
   * checks come first, so nobody without access learns whether a receipt exists.
   */
  async function printReceipt(
    ctx: TenantContext,
    paymentId: string,
    channel: ReceiptPrintChannel,
    recipient?: { explicit: string | null },
  ): Promise<
    PdfFile & {
      to: string | null;
      receiptNumber: string;
      customerName: string;
      organizationName: string;
      amount: string;
    }
  > {
    const notFound = 'Payment not found.';
    // Cheap access check before the letterhead (logo) is read from storage.
    await withTenant(prisma, ctx, async (tx) => {
      const p = await tx.payment.findFirst({
        where: { id: paymentId, organizationId: ctx.organizationId },
        select: { projectId: true },
      });
      if (!p) throw new NotFoundError(notFound);
      assertFinancePermission(
        ctx,
        p.projectId,
        channel === 'EMAIL' ? 'finance.receipt.issue' : 'finance.payment.view',
        notFound,
      );
    });
    const letterhead = await loadLetterhead(ctx);

    return withTenant(prisma, ctx, async (tx) => {
      const payment = await tx.payment.findFirst({
        where: { id: paymentId, organizationId: ctx.organizationId },
        select: {
          projectId: true,
          paymentNumber: true,
          amount: true,
          mode: true,
          referenceNumber: true,
          bankName: true,
          paymentDate: true,
          clearedDate: true,
          bouncedDate: true,
          status: true,
          statusReason: true,
          receipt: { select: { id: true, receiptNumber: true, issuedAt: true } },
          customer: { select: customerSelect },
          booking: { select: { bookingNumber: true, unit: { select: unitSelect } } },
          allocations: {
            where: { reversedAt: null },
            select: { amount: true, invoice: { select: { invoiceNumber: true } } },
            orderBy: { createdAt: 'asc' },
          },
        },
      });
      if (!payment) throw new NotFoundError(notFound);
      assertFinancePermission(
        ctx,
        payment.projectId,
        channel === 'EMAIL' ? 'finance.receipt.issue' : 'finance.payment.view',
        notFound,
      );
      const receipt = payment.receipt;
      if (!receipt) {
        throw invalidState(
          'This payment has no receipt yet. A receipt is issued when the payment clears.',
        );
      }
      const voided = payment.status === 'BOUNCED' || payment.status === 'REVERSED';
      if (channel === 'EMAIL' && voided) {
        throw invalidState('Receipts of bounced or reversed payments cannot be emailed.');
      }
      let to: string | null = null;
      if (channel === 'EMAIL') {
        to = recipient?.explicit ?? payment.customer.email;
        if (!to) {
          throw new AppError(ErrorCode.VALIDATION_FAILED, 'Some fields are invalid.', {
            details: [
              { field: 'to', message: 'This customer has no email on file. Enter an address.' },
            ],
          });
        }
      }

      // One copy at a time per receipt (receipts are insert-only, so no row lock).
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`receipt-print:${receipt.id}`}, 0))`;
      const originals = await tx.receiptPrint.count({
        where: { organizationId: ctx.organizationId, receiptId: receipt.id, copyType: 'ORIGINAL' },
      });
      const copyType: ReceiptCopyType = originals > 0 ? 'DUPLICATE' : 'ORIGINAL';
      await tx.receiptPrint.create({
        data: {
          organizationId: ctx.organizationId,
          receiptId: receipt.id,
          copyType,
          channel,
          printedByMemberId: ctx.memberId,
        },
        select: { id: true },
      });
      await writeAudit(tx, ctx, {
        action: channel === 'EMAIL' ? 'receipt.emailed' : 'receipt.printed',
        entityType: 'payment',
        entityId: paymentId,
        entityLabel: `${payment.paymentNumber} · ${receipt.receiptNumber}`,
        after: {
          receiptNumber: receipt.receiptNumber,
          copyType,
          // Never the address itself (personal data): only whose it was.
          ...(channel === 'EMAIL'
            ? { recipient: recipient?.explicit ? 'Other address' : 'Customer email on file' }
            : {}),
        },
      });

      const allocated = payment.allocations.reduce(
        (sum, a) => sum.add(a.amount),
        payment.amount.mul(0),
      );
      const amount = money(payment.amount);
      const voidReason = voided
        ? payment.status === 'BOUNCED'
          ? `cheque bounced${payment.bouncedDate ? ` on ${day(payment.bouncedDate)}` : ''}`
          : 'payment reversed'
        : null;
      const body = await renderWithLetterhead(receiptDocument, {
        letterhead,
        receiptNumber: receipt.receiptNumber,
        issuedAt: receipt.issuedAt,
        copyType,
        paymentNumber: payment.paymentNumber,
        paymentDate: isoDay(payment.paymentDate),
        clearedDate: day(payment.clearedDate),
        amount,
        modeLabel: FINANCE_LABELS.paymentMode[payment.mode],
        referenceNumber: payment.referenceNumber,
        bankName: payment.bankName,
        voidReason,
        customer: toParty(ctx, payment.customer),
        bookingNumber: payment.booking.bookingNumber,
        unit: toUnitData(payment.booking.unit),
        // A void receipt applies to nothing (its allocations were reversed).
        allocations: voided
          ? []
          : payment.allocations.map((a) => ({
              label: `Demand ${a.invoice.invoiceNumber ?? ''}`.trim(),
              amount: money(a.amount),
            })),
        unallocated: voided ? '0.00' : money(payment.amount.sub(allocated)),
        generatedAt: new Date(),
      });
      return {
        fileName: pdfName(
          copyType === 'DUPLICATE' ? `${receipt.receiptNumber}-duplicate` : receipt.receiptNumber,
        ),
        body,
        to,
        receiptNumber: receipt.receiptNumber,
        customerName: payment.customer.fullName,
        organizationName: letterhead.legalName ?? letterhead.name,
        amount,
      };
    });
  }

  /** Booking data for the allotment letter and the booking form (access checked). */
  async function loadBooking(
    ctx: TenantContext,
    bookingId: string,
    allowed: (b: { status: BookingStatus; confirmedAt: Date | null }) => string | null,
  ): Promise<BookingDocData> {
    const notFound = 'Booking not found.';
    const head = await withTenant(prisma, ctx, async (tx) => {
      const b = await tx.booking.findFirst({
        where: { id: bookingId, organizationId: ctx.organizationId },
        select: { projectId: true, unitId: true },
      });
      if (!b) throw new NotFoundError(notFound);
      assertBookingPermission(ctx, b.projectId, 'booking.view', notFound);
      // Lazy hold expiry: a hold past its time must not print as a live booking.
      await expireDueHolds(tx, ctx.organizationId, { unitIds: [b.unitId] });
      return b;
    });
    const letterhead = await loadLetterhead(ctx);
    return withTenant(prisma, ctx, async (tx) => {
      const b = await tx.booking.findFirst({
        where: { id: bookingId, organizationId: ctx.organizationId, projectId: head.projectId },
        select: {
          bookingNumber: true,
          status: true,
          createdAt: true,
          confirmedAt: true,
          listPrice: true,
          discountAmount: true,
          discountReason: true,
          gstAmount: true,
          agreementValue: true,
          bookingAmount: true,
          bookingAmountReference: true,
          paymentPlanName: true,
          channelPartnerName: true,
          agreementDate: true,
          agreementNumber: true,
          customer: { select: customerSelect },
          unit: { select: unitSelect },
          salesMember: { select: { user: { select: { fullName: true } } } },
          applicants: {
            select: { relation: true, customer: { select: customerSelect } },
            orderBy: { position: 'asc' },
          },
          priceComponents: {
            select: { label: true, amount: true, discountAmount: true, gstAmount: true },
            orderBy: { sortOrder: 'asc' },
          },
          schedule: {
            where: { status: { not: 'CANCELLED' } },
            select: {
              label: true,
              percentage: true,
              trigger: true,
              daysAfter: true,
              dueDate: true,
              amount: true,
              gstAmount: true,
            },
            orderBy: { sortOrder: 'asc' },
          },
        },
      });
      if (!b) throw new NotFoundError(notFound);
      const refusal = allowed(b);
      if (refusal) throw invalidState(refusal);
      const { listPrice, gstAmount, agreementValue } = b;
      return {
        letterhead,
        bookingNumber: b.bookingNumber,
        statusLabel: BOOKING_LABELS.bookingStatus[b.status],
        bookingDate: b.createdAt.toISOString().slice(0, 10),
        confirmedDate: day(b.confirmedAt),
        customer: toParty(ctx, b.customer),
        coApplicants: b.applicants.map((a) => ({
          party: toParty(ctx, a.customer),
          relation: a.relation,
        })),
        unit: toUnitData(b.unit),
        // Null until the price is frozen (confirmation requested).
        price:
          listPrice !== null && gstAmount !== null && agreementValue !== null
            ? {
                lines: b.priceComponents.map((c) => ({
                  label: c.label,
                  amount: money(c.amount),
                  discount: money(c.discountAmount),
                  gst: money(c.gstAmount),
                })),
                listPrice: money(listPrice),
                discount: money(b.discountAmount),
                discountReason: b.discountReason,
                gst: money(gstAmount),
                agreementValue: money(agreementValue),
              }
            : null,
        paymentPlanName: b.paymentPlanName,
        schedule: b.schedule.map((s) => ({
          label: s.label,
          percentage: `${decimalText(s.percentage)}%`,
          dueDate: day(s.dueDate),
          trigger:
            s.trigger === 'DAYS_AFTER_BOOKING' && s.daysAfter !== null
              ? `${s.daysAfter} days after booking`
              : BOOKING_LABELS.planTrigger[s.trigger],
          amount: money(s.amount),
          gst: money(s.gstAmount),
        })),
        bookingAmount: b.bookingAmount ? money(b.bookingAmount) : null,
        bookingAmountReference: b.bookingAmountReference,
        salesPerson: b.salesMember?.user.fullName ?? null,
        channelPartner: b.channelPartnerName,
        agreementDate: day(b.agreementDate),
        agreementNumber: b.agreementNumber,
        generatedAt: new Date(),
      };
    });
  }

  return {
    /** GET /finance/payments/{id}/receipt.pdf — ORIGINAL the first time, DUPLICATE after. */
    async receipt(ctx: TenantContext, paymentId: string): Promise<PdfFile> {
      const { fileName, body } = await printReceipt(ctx, paymentId, 'DOWNLOAD');
      return { fileName, body };
    },

    /** POST /finance/payments/{id}/receipt/email — the PDF to the customer (or `to`). */
    async emailReceipt(
      ctx: TenantContext,
      paymentId: string,
      input: ReceiptEmailInput,
    ): Promise<void> {
      const file = await printReceipt(ctx, paymentId, 'EMAIL', { explicit: input.to });
      if (!file.to) throw new Error('Receipt email without a recipient');
      // Delivery problems are logged by the email service (the copy stays recorded).
      await email.send(
        receiptMessage({
          to: file.to,
          customerName: file.customerName,
          organizationName: file.organizationName,
          receiptNumber: file.receiptNumber,
          amount: inr(file.amount),
          pdf: file.body,
        }),
      );
    },

    /** GET /finance/invoices/{id}/demand-letter.pdf — issued (or paid) demands only. */
    async demandLetter(ctx: TenantContext, invoiceId: string): Promise<PdfFile> {
      const notFound = 'Demand not found.';
      await withTenant(prisma, ctx, async (tx) => {
        const i = await tx.invoice.findFirst({
          where: { id: invoiceId, organizationId: ctx.organizationId },
          select: { projectId: true },
        });
        if (!i) throw new NotFoundError(notFound);
        assertFinancePermission(ctx, i.projectId, 'finance.invoice.view', notFound);
      });
      const letterhead = await loadLetterhead(ctx);
      const data = await withTenant(prisma, ctx, async (tx) => {
        const i = await tx.invoice.findFirst({
          where: { id: invoiceId, organizationId: ctx.organizationId },
          select: {
            projectId: true,
            invoiceNumber: true,
            status: true,
            issueDate: true,
            dueDate: true,
            subtotal: true,
            gstAmount: true,
            total: true,
            paidAmount: true,
            notes: true,
            customer: { select: customerSelect },
            booking: { select: { bookingNumber: true, unit: { select: unitSelect } } },
            items: {
              select: { description: true, amount: true, gstAmount: true },
              orderBy: { sortOrder: 'asc' },
            },
          },
        });
        if (!i) throw new NotFoundError(notFound);
        assertFinancePermission(ctx, i.projectId, 'finance.invoice.view', notFound);
        if (
          !(LETTER_INVOICE_STATUSES as readonly string[]).includes(i.status) ||
          !i.invoiceNumber ||
          !i.issueDate
        ) {
          throw invalidState('Demand letters are available for issued demands only.');
        }
        return {
          letterhead,
          invoiceNumber: i.invoiceNumber,
          issueDate: isoDay(i.issueDate),
          dueDate: isoDay(i.dueDate),
          customer: toParty(ctx, i.customer),
          bookingNumber: i.booking.bookingNumber,
          unit: toUnitData(i.booking.unit),
          items: i.items.map((it) => ({
            description: it.description,
            amount: money(it.amount),
            gstAmount: money(it.gstAmount),
            total: money(it.amount.add(it.gstAmount)),
          })),
          subtotal: money(i.subtotal),
          gstAmount: money(i.gstAmount),
          total: money(i.total),
          paidAmount: money(i.paidAmount),
          outstanding: money(i.total.sub(i.paidAmount)),
          notes: i.notes,
          generatedAt: new Date(),
        };
      });
      return {
        fileName: pdfName(data.invoiceNumber),
        body: await renderWithLetterhead(demandLetterDocument, data),
      };
    },

    /** GET /bookings/{id}/allotment-letter.pdf — sold bookings only. */
    async allotmentLetter(ctx: TenantContext, bookingId: string): Promise<PdfFile> {
      const data = await loadBooking(ctx, bookingId, (b) =>
        ALLOTMENT_STATUSES.includes(b.status)
          ? null
          : 'Allotment letters are available for confirmed bookings only.',
      );
      return {
        fileName: pdfName(`allotment-letter-${data.bookingNumber}`),
        body: await renderWithLetterhead(allotmentLetterDocument, data),
      };
    },

    /**
     * GET /procurement/orders/{id}/purchase-order.pdf — approved orders only
     * (`procurement.po.view`, organization-wide, checked on the route).
     */
    async purchaseOrder(ctx: TenantContext, orderId: string): Promise<PdfFile> {
      const letterhead = await loadLetterhead(ctx);
      const data = await withTenant(prisma, ctx, async (tx) => {
        const o = await tx.purchaseOrder.findFirst({
          where: { organizationId: ctx.organizationId, id: orderId },
          select: {
            poNumber: true,
            status: true,
            orderDate: true,
            expectedDate: true,
            paymentTerms: true,
            notes: true,
            taxableValue: true,
            gstAmount: true,
            total: true,
            request: { select: { requestNumber: true } },
            quotation: { select: { quotationNumber: true, vendorReference: true } },
            warehouse: { select: { name: true, code: true, address: true } },
            project: { select: { name: true } },
            vendor: {
              select: {
                name: true,
                legalName: true,
                gstin: true,
                addressLine: true,
                city: true,
                state: true,
                pincode: true,
                contactName: true,
                phone: true,
                email: true,
              },
            },
            lines: {
              orderBy: { lineNo: 'asc' },
              select: {
                quantity: true,
                rate: true,
                gstRate: true,
                taxableValue: true,
                gstAmount: true,
                item: { select: { itemCode: true, name: true, unit: true } },
              },
            },
          },
        });
        if (!o) throw new NotFoundError('Purchase order not found.');
        if (!['APPROVED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED'].includes(o.status)) {
          throw invalidState('A purchase order can be printed once it is approved.');
        }
        const v = o.vendor;
        return {
          letterhead,
          poNumber: o.poNumber,
          orderDate: isoDay(o.orderDate),
          expectedDate: day(o.expectedDate),
          requestNumber: o.request.requestNumber,
          quotationReference: o.quotation
            ? (o.quotation.vendorReference ?? o.quotation.quotationNumber)
            : null,
          vendor: {
            name: v.name,
            legalName: v.legalName,
            gstin: v.gstin,
            address: joinParts([v.addressLine, v.city, v.state, v.pincode]) || null,
            contact: joinParts([v.contactName, v.phone, v.email], ' · ') || null,
          },
          deliverTo: {
            name: `${o.warehouse.name} (${o.warehouse.code})`,
            address: o.warehouse.address,
            project: o.project?.name ?? null,
          },
          lines: o.lines.map((l) => ({
            description: `${l.item.name} (${l.item.itemCode})`,
            quantity: `${l.quantity.toString()} ${STOCK_UNIT_SHORT[l.item.unit as StockUnit]}`,
            rate: l.rate.toFixed(2),
            gstRate: l.gstRate.toFixed(0),
            taxableValue: money(l.taxableValue),
            gstAmount: money(l.gstAmount),
            total: money(l.taxableValue.add(l.gstAmount)),
          })),
          taxableValue: money(o.taxableValue),
          gstAmount: money(o.gstAmount),
          total: money(o.total),
          paymentTerms: o.paymentTerms,
          notes: o.notes,
          generatedAt: new Date(),
        };
      });
      return {
        fileName: pdfName(`purchase-order-${data.poNumber}`),
        body: await renderWithLetterhead(purchaseOrderDocument, data),
      };
    },

    /** GET /bookings/{id}/booking-form.pdf — not for expired or released holds. */
    async bookingForm(ctx: TenantContext, bookingId: string): Promise<PdfFile> {
      const data = await loadBooking(ctx, bookingId, (b) =>
        b.status === 'EXPIRED' || (b.status === 'CANCELLED' && !b.confirmedAt)
          ? 'There is no booking form for a hold that expired or was released.'
          : null,
      );
      return {
        fileName: pdfName(`booking-form-${data.bookingNumber}`),
        body: await renderWithLetterhead(bookingFormDocument, data),
      };
    },
  };
}

export type PdfDocumentsService = ReturnType<typeof createPdfDocumentsService>;
