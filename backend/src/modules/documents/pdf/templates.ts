import { amountInWordsIndian, type ReceiptCopyType } from '@buildora/shared';
import type { Content, TDocumentDefinitions } from 'pdfmake/interfaces.js';
import {
  bankDetails,
  calendarDate,
  COLORS,
  CONTENT_WIDTH,
  dataTable,
  documentShell,
  fieldGrid,
  indiaDate,
  inr,
  joinParts,
  letterFooterText,
  letterheadBlock,
  rule,
  sectionHeading,
  signatureBlock,
  signatureLine,
  titleBand,
  twoColumns,
  type Letterhead,
} from './layout.js';

/**
 * The four generated documents (docs/PRODUCT_REQUIREMENTS.md §6.3). Each builder takes
 * plain, already-authorised data (money as decimal strings, dates as YYYY-MM-DD) and
 * returns a pdfmake definition; nothing here touches the database.
 */

/** Drops the optional blocks that are absent (contextually types the literal array). */
const compact = (items: (Content | null)[]): Content[] =>
  items.filter((c): c is Content => c !== null);

/** Customer contact block; contact details are null when the viewer may not see them. */
export interface PartyData {
  name: string;
  code: string;
  phone: string | null;
  email: string | null;
  address: string | null;
}

export interface UnitData {
  projectName: string;
  projectCode: string;
  projectReraNumber: string | null;
  projectAddress: string | null;
  buildingName: string;
  unitNumber: string;
  floorLabel: string;
  unitType: string;
  configuration: string | null;
  carpetArea: string | null;
  builtUpArea: string | null;
  superBuiltUpArea: string | null;
  plotArea: string | null;
  facing: string | null;
}

const unitLabel = (u: UnitData) => `${u.buildingName} · Unit ${u.unitNumber}`;

function partyLines(p: PartyData): Content {
  return {
    stack: [
      { text: p.name, bold: true },
      ...(p.address ? [{ text: p.address }] : []),
      ...(p.phone || p.email
        ? [{ text: joinParts([p.phone, p.email], '  ·  '), color: COLORS.muted }]
        : []),
      { text: `Customer ${p.code}`, color: COLORS.muted },
    ],
  };
}

function unitGrid(u: UnitData): Content {
  return twoColumns(
    fieldGrid(
      [
        ['Project', `${u.projectName} (${u.projectCode})`],
        ['Project RERA no.', u.projectReraNumber],
        ['Building', u.buildingName],
        ['Unit', u.unitNumber],
        ['Floor', u.floorLabel],
        ['Type', joinParts([u.unitType, u.configuration], ' · ')],
      ],
      95,
    ),
    fieldGrid(
      [
        ['Carpet area', u.carpetArea],
        ['Built-up area', u.builtUpArea],
        ['Super built-up area', u.superBuiltUpArea],
        ['Plot area', u.plotArea],
        ['Facing', u.facing],
        ['Site address', u.projectAddress],
      ],
      105,
    ),
  );
}

// ─── Receipt ─────────────────────────────────────────────────────────────────────

export interface ReceiptData {
  letterhead: Letterhead;
  receiptNumber: string;
  issuedAt: Date;
  copyType: ReceiptCopyType;
  paymentNumber: string;
  paymentDate: string;
  clearedDate: string | null;
  amount: string;
  modeLabel: string;
  referenceNumber: string | null;
  bankName: string | null;
  /** Set when the payment later bounced or was reversed: the receipt is void. */
  voidReason: string | null;
  customer: PartyData;
  bookingNumber: string;
  unit: UnitData;
  allocations: { label: string; amount: string }[];
  unallocated: string;
  generatedAt: Date;
}

export function receiptDocument(d: ReceiptData): TDocumentDefinitions {
  // "Cheque (ref. 000123, SBI)" / "UPI (ref. 4411…)" / "Cash".
  const details = joinParts([d.referenceNumber ? `ref. ${d.referenceNumber}` : null, d.bankName]);
  const instrument = details ? `${d.modeLabel} (${details})` : d.modeLabel;
  const tag =
    d.copyType === 'DUPLICATE'
      ? { text: 'DUPLICATE COPY', color: COLORS.danger }
      : { text: 'ORIGINAL' };
  const applied = d.allocations.map((a) => [a.label, inr(a.amount)]);
  if (d.unallocated !== '0.00')
    applied.push(['Advance (not yet applied to a demand)', inr(d.unallocated)]);

  const content = compact([
    letterheadBlock(d.letterhead),
    titleBand('PAYMENT RECEIPT', tag),
    ...(d.voidReason
      ? [
          {
            text: `VOID — ${d.voidReason}`,
            bold: true,
            color: COLORS.danger,
            margin: [0, 0, 0, 8],
          } satisfies Content,
        ]
      : []),
    twoColumns(
      fieldGrid(
        [
          ['Receipt no.', d.receiptNumber],
          ['Receipt date', indiaDate(d.issuedAt)],
          ['Payment no.', d.paymentNumber],
        ],
        80,
      ),
      fieldGrid(
        [
          ['Booking no.', d.bookingNumber],
          ['Unit', unitLabel(d.unit)],
          ['Project', d.unit.projectName],
        ],
        70,
      ),
    ),
    rule(4, 8),
    {
      text: [
        'Received with thanks from ',
        { text: d.customer.name, bold: true },
        ` (customer ${d.customer.code}) the sum of `,
        { text: inr(d.amount), bold: true },
        ` by ${instrument} dated ${calendarDate(d.paymentDate)}`,
        d.clearedDate && d.clearedDate !== d.paymentDate
          ? `, realised on ${calendarDate(d.clearedDate)}`
          : '',
        `, towards booking ${d.bookingNumber} for ${unitLabel(d.unit)}, ${d.unit.projectName}.`,
      ],
      margin: [0, 0, 0, 8],
    },
    {
      table: {
        widths: ['*'],
        body: [
          [
            {
              stack: [
                { text: 'Amount in words', color: COLORS.muted, fontSize: 8 },
                { text: amountInWordsIndian(d.amount), bold: true },
              ],
              margin: [6, 4, 6, 4],
            },
          ],
        ],
      },
      layout: { fillColor: COLORS.band, hLineWidth: () => 0, vLineWidth: () => 0 },
      margin: [0, 0, 0, 8],
    },
    ...(applied.length > 0
      ? [
          sectionHeading('Applied to'),
          dataTable(
            [
              { header: 'Towards', width: '*' },
              { header: 'Amount', width: 110, align: 'right' },
            ],
            applied,
            [['Total received', inr(d.amount)]],
          ),
        ]
      : []),
    {
      text:
        d.modeLabel === 'Cheque'
          ? 'This receipt is valid only for the amount actually realised by the bank.'
          : 'Please keep this receipt for your records.',
      color: COLORS.muted,
      fontSize: 8,
      margin: [0, 6, 0, 0],
    },
    signatureBlock(d.letterhead),
    letterFooterText(d.letterhead),
  ]);

  return documentShell({
    title: `Receipt ${d.receiptNumber}`,
    reference: `${d.receiptNumber}${d.copyType === 'DUPLICATE' ? ' (duplicate)' : ''}`,
    generatedAt: d.generatedAt,
    content,
    ...(d.voidReason ? { watermark: 'VOID' } : {}),
  });
}

// ─── Demand letter ───────────────────────────────────────────────────────────────

export interface DemandLetterData {
  letterhead: Letterhead;
  invoiceNumber: string;
  issueDate: string;
  dueDate: string;
  customer: PartyData;
  bookingNumber: string;
  unit: UnitData;
  items: { description: string; amount: string; gstAmount: string; total: string }[];
  subtotal: string;
  gstAmount: string;
  total: string;
  paidAmount: string;
  outstanding: string;
  notes: string | null;
  generatedAt: Date;
}

export function demandLetterDocument(d: DemandLetterData): TDocumentDefinitions {
  const paid = d.paidAmount !== '0.00';
  const content = compact([
    letterheadBlock(d.letterhead),
    titleBand('DEMAND LETTER', { text: d.invoiceNumber }),
    twoColumns(
      { stack: [{ text: 'To', color: COLORS.muted }, partyLines(d.customer)] },
      fieldGrid(
        [
          ['Demand no.', d.invoiceNumber],
          ['Date', calendarDate(d.issueDate)],
          ['Due date', calendarDate(d.dueDate)],
          ['Booking no.', d.bookingNumber],
        ],
        70,
      ),
    ),
    {
      text: `Subject: Demand for payment — ${unitLabel(d.unit)}, ${d.unit.projectName}`,
      bold: true,
      margin: [0, 12, 0, 6],
    },
    { text: `Dear ${d.customer.name},`, margin: [0, 0, 0, 6] },
    {
      text: `As per the payment schedule of your booking ${d.bookingNumber}, the following instalment is now due. We request you to pay ${inr(d.outstanding)} on or before ${calendarDate(d.dueDate)}.`,
      margin: [0, 0, 0, 8],
    },
    dataTable(
      [
        { header: 'Particulars', width: '*' },
        { header: 'Amount', width: 85, align: 'right' },
        { header: 'GST', width: 70, align: 'right' },
        { header: 'Total', width: 90, align: 'right' },
      ],
      d.items.map((i) => [i.description, inr(i.amount), inr(i.gstAmount), inr(i.total)]),
      [
        ['Total demand', inr(d.subtotal), inr(d.gstAmount), inr(d.total)],
        ...(paid ? [['Less: received against this demand', '', '', `− ${inr(d.paidAmount)}`]] : []),
        ['Amount payable', '', '', inr(d.outstanding)],
      ],
    ),
    {
      text: `Amount payable in words: ${amountInWordsIndian(d.outstanding)}`,
      color: COLORS.muted,
      margin: [0, 0, 0, 6],
    },
    ...(d.notes ? [{ text: d.notes, margin: [0, 4, 0, 4] } satisfies Content] : []),
    bankDetails(d.letterhead),
    {
      text: 'Please quote the demand number with your payment. Delayed payments may attract interest as per your agreement. Ignore this letter if you have already paid.',
      color: COLORS.muted,
      fontSize: 8.5,
      margin: [0, 8, 0, 0],
    },
    signatureBlock(d.letterhead),
    letterFooterText(d.letterhead),
  ]);

  return documentShell({
    title: `Demand letter ${d.invoiceNumber}`,
    reference: d.invoiceNumber,
    generatedAt: d.generatedAt,
    content,
  });
}

// ─── Booking details shared by the allotment letter and the booking form ────────

export interface PriceLine {
  label: string;
  amount: string;
  discount: string;
  gst: string;
}

export interface ScheduleLine {
  label: string;
  percentage: string;
  dueDate: string | null;
  trigger: string;
  amount: string;
  gst: string;
}

export interface BookingDocData {
  letterhead: Letterhead;
  bookingNumber: string;
  statusLabel: string;
  bookingDate: string;
  confirmedDate: string | null;
  customer: PartyData;
  coApplicants: { party: PartyData; relation: string | null }[];
  unit: UnitData;
  /** Null until the price is frozen (before confirmation is requested). */
  price: {
    lines: PriceLine[];
    listPrice: string;
    discount: string;
    discountReason: string | null;
    gst: string;
    agreementValue: string;
  } | null;
  paymentPlanName: string | null;
  schedule: ScheduleLine[];
  bookingAmount: string | null;
  bookingAmountReference: string | null;
  salesPerson: string | null;
  channelPartner: string | null;
  agreementDate: string | null;
  agreementNumber: string | null;
  generatedAt: Date;
}

function priceTable(p: NonNullable<BookingDocData['price']>): Content[] {
  const hasDiscount = p.discount !== '0.00';
  return [
    dataTable(
      [
        { header: 'Component', width: '*' },
        { header: 'Amount', width: 85, align: 'right' },
        ...(hasDiscount ? [{ header: 'Discount', width: 70, align: 'right' as const }] : []),
        { header: 'GST', width: 70, align: 'right' },
      ],
      p.lines.map((l) => [
        l.label,
        inr(l.amount),
        ...(hasDiscount ? [l.discount === '0.00' ? '—' : `− ${inr(l.discount)}`] : []),
        inr(l.gst),
      ]),
      [['Total', inr(p.listPrice), ...(hasDiscount ? [`− ${inr(p.discount)}`] : []), inr(p.gst)]],
    ),
    fieldGrid([
      ['Agreement value', `${inr(p.agreementValue)} (${amountInWordsIndian(p.agreementValue)})`],
      ['Discount reason', hasDiscount ? p.discountReason : null],
    ]),
  ];
}

function scheduleTable(lines: ScheduleLine[]): Content {
  return dataTable(
    [
      { header: 'Instalment', width: '*' },
      { header: '%', width: 40, align: 'right' },
      { header: 'Due', width: 95 },
      { header: 'Amount', width: 80, align: 'right' },
      { header: 'GST', width: 65, align: 'right' },
    ],
    lines.map((l) => [
      l.label,
      l.percentage,
      l.dueDate ? calendarDate(l.dueDate) : l.trigger,
      inr(l.amount),
      inr(l.gst),
    ]),
  );
}

// ─── Allotment letter ────────────────────────────────────────────────────────────

export function allotmentLetterDocument(d: BookingDocData): TDocumentDefinitions {
  const applicants = [d.customer.name, ...d.coApplicants.map((c) => c.party.name)];
  const content = compact([
    letterheadBlock(d.letterhead),
    titleBand('ALLOTMENT LETTER', { text: d.bookingNumber }),
    twoColumns(
      {
        stack: [
          { text: 'To', color: COLORS.muted },
          partyLines(d.customer),
          ...d.coApplicants.map((c) => ({
            text: `and ${c.party.name}${c.relation ? ` (${c.relation})` : ''}`,
          })),
        ],
      },
      fieldGrid(
        [
          ['Date', indiaDate(d.generatedAt)],
          ['Booking no.', d.bookingNumber],
          ['Confirmed on', calendarDate(d.confirmedDate)],
          ['Agreement no.', d.agreementNumber],
        ],
        80,
      ),
    ),
    {
      text: `Subject: Allotment of ${unitLabel(d.unit)} in ${d.unit.projectName}`,
      bold: true,
      margin: [0, 12, 0, 6],
    },
    { text: `Dear ${applicants.join(', ')},`, margin: [0, 0, 0, 6] },
    {
      text: `We are pleased to confirm the allotment of the unit described below to you against booking ${d.bookingNumber}, subject to the terms of the agreement for sale and timely payment of the instalments in the payment schedule.`,
      margin: [0, 0, 0, 6],
    },
    sectionHeading('Unit'),
    unitGrid(d.unit),
    ...(d.price ? [sectionHeading('Price'), ...priceTable(d.price)] : []),
    ...(d.schedule.length > 0
      ? [
          sectionHeading(`Payment schedule${d.paymentPlanName ? ` — ${d.paymentPlanName}` : ''}`),
          scheduleTable(d.schedule),
        ]
      : []),
    bankDetails(d.letterhead),
    {
      text: 'This letter confirms the allotment only. The conveyance of the unit takes place through the registered agreement and sale deed.',
      color: COLORS.muted,
      fontSize: 8.5,
      margin: [0, 8, 0, 0],
    },
    signatureBlock(d.letterhead),
    letterFooterText(d.letterhead),
  ]);

  return documentShell({
    title: `Allotment letter ${d.bookingNumber}`,
    reference: `Allotment ${d.bookingNumber}`,
    generatedAt: d.generatedAt,
    content,
  });
}

// ─── Booking form ────────────────────────────────────────────────────────────────

const blank = '______________________________';

function applicantGrid(title: string, p: PartyData, relation?: string | null): Content {
  return {
    stack: [
      sectionHeading(title),
      fieldGrid([
        ['Name', p.name],
        ['Customer code', p.code],
        ['Relation', relation ?? null],
        ['Phone', p.phone ?? blank],
        ['Email', p.email ?? blank],
        ['Address', p.address ?? blank],
      ]),
    ],
    unbreakable: true,
  };
}

export function bookingFormDocument(d: BookingDocData): TDocumentDefinitions {
  const signatures = d.coApplicants.length > 0 ? 3 : 2;
  const signatureWidth = Math.floor((CONTENT_WIDTH - 18 * (signatures - 1)) / signatures);
  const content = compact([
    letterheadBlock(d.letterhead),
    titleBand('BOOKING APPLICATION FORM', { text: d.bookingNumber }),
    twoColumns(
      fieldGrid(
        [
          ['Booking no.', d.bookingNumber],
          ['Booking date', calendarDate(d.bookingDate)],
          ['Status', d.statusLabel],
        ],
        80,
      ),
      fieldGrid(
        [
          ['Sales executive', d.salesPerson],
          ['Channel partner', d.channelPartner],
          ['Payment plan', d.paymentPlanName],
        ],
        90,
      ),
    ),
    applicantGrid('Primary applicant', d.customer),
    ...d.coApplicants.map((c, i) => applicantGrid(`Co-applicant ${i + 1}`, c.party, c.relation)),
    sectionHeading('Unit applied for'),
    unitGrid(d.unit),
    ...(d.price ? [sectionHeading('Price'), ...priceTable(d.price)] : []),
    ...(d.bookingAmount
      ? [
          sectionHeading('Booking amount'),
          fieldGrid([
            ['Amount', `${inr(d.bookingAmount)} (${amountInWordsIndian(d.bookingAmount)})`],
            ['Reference', d.bookingAmountReference],
          ]),
        ]
      : []),
    ...(d.schedule.length > 0
      ? [sectionHeading('Payment schedule'), scheduleTable(d.schedule)]
      : []),
    // Declaration and every signature stay on one page together.
    {
      stack: [
        sectionHeading('Declaration'),
        {
          text: 'I/We have read and understood the price, payment schedule and terms of this booking and agree to abide by them. I/We confirm that the particulars given above are true. I/We understand that the allotment is confirmed only by a separate allotment letter.',
          margin: [0, 0, 0, 6],
        },
        {
          columns: [
            signatureLine('Signature of primary applicant', signatureWidth),
            ...(d.coApplicants.length > 0
              ? [signatureLine('Signature of co-applicant(s)', signatureWidth)]
              : []),
            signatureLine('Date and place', signatureWidth),
          ],
          columnGap: 18,
        },
        signatureBlock(d.letterhead, 'Accepted by'),
      ],
      unbreakable: true,
    },
    letterFooterText(d.letterhead),
  ]);

  return documentShell({
    title: `Booking form ${d.bookingNumber}`,
    reference: `Booking form ${d.bookingNumber}`,
    generatedAt: d.generatedAt,
    content,
  });
}

// ─── Purchase order (Phase 7.4) ──────────────────────────────────────────────────

export interface PurchaseOrderPdfData {
  letterhead: Letterhead;
  poNumber: string;
  orderDate: string;
  expectedDate: string | null;
  requestNumber: string;
  quotationReference: string | null;
  vendor: {
    name: string;
    legalName: string | null;
    gstin: string | null;
    address: string | null;
    contact: string | null;
  };
  deliverTo: { name: string; address: string | null; project: string | null };
  lines: {
    description: string;
    quantity: string;
    rate: string;
    gstRate: string;
    taxableValue: string;
    gstAmount: string;
    total: string;
  }[];
  taxableValue: string;
  gstAmount: string;
  total: string;
  paymentTerms: string | null;
  notes: string | null;
  generatedAt: Date;
}

export function purchaseOrderDocument(d: PurchaseOrderPdfData): TDocumentDefinitions {
  const content = compact([
    letterheadBlock(d.letterhead),
    titleBand('PURCHASE ORDER', { text: d.poNumber }),
    twoColumns(
      {
        stack: compact([
          { text: 'To', color: COLORS.muted },
          { text: d.vendor.legalName ?? d.vendor.name, bold: true },
          d.vendor.address ? { text: d.vendor.address } : null,
          d.vendor.gstin ? { text: `GSTIN: ${d.vendor.gstin}` } : null,
          d.vendor.contact ? { text: d.vendor.contact } : null,
        ]),
      },
      fieldGrid(
        [
          ['PO no.', d.poNumber],
          ['Date', calendarDate(d.orderDate)],
          ['Deliver by', d.expectedDate ? calendarDate(d.expectedDate) : 'As agreed'],
          ['Our request', d.requestNumber],
          ['Your quotation', d.quotationReference],
        ],
        80,
      ),
    ),
    sectionHeading('Deliver to'),
    {
      text: joinParts(
        [
          d.deliverTo.name,
          d.deliverTo.address,
          d.deliverTo.project ? `Project: ${d.deliverTo.project}` : null,
        ],
        '\n',
      ),
      margin: [0, 0, 0, 8],
    },
    dataTable(
      [
        { header: 'Item', width: '*' },
        { header: 'Quantity', width: 62, align: 'right' },
        { header: 'Rate', width: 58, align: 'right' },
        { header: 'GST', width: 30, align: 'right' },
        { header: 'Taxable', width: 70, align: 'right' },
        { header: 'GST amt', width: 60, align: 'right' },
        { header: 'Total', width: 72, align: 'right' },
      ],
      d.lines.map((l) => [
        l.description,
        l.quantity,
        inr(l.rate),
        `${l.gstRate}%`,
        inr(l.taxableValue),
        inr(l.gstAmount),
        inr(l.total),
      ]),
      [['Total', '', '', '', inr(d.taxableValue), inr(d.gstAmount), inr(d.total)]],
    ),
    {
      text: `Order value in words: ${amountInWordsIndian(d.total)}`,
      color: COLORS.muted,
      margin: [0, 0, 0, 6],
    },
    d.paymentTerms ? fieldGrid([['Payment terms', d.paymentTerms]], 90) : null,
    d.notes ? { text: d.notes, margin: [0, 4, 0, 4] } : null,
    {
      text: 'Please quote the PO number on your delivery challan and invoice. Goods are accepted after inspection at the delivery address; rejected goods are returned at your cost.',
      color: COLORS.muted,
      fontSize: 8.5,
      margin: [0, 8, 0, 0],
    },
    signatureBlock(d.letterhead),
    letterFooterText(d.letterhead),
  ]);
  return documentShell({
    title: `Purchase order ${d.poNumber}`,
    reference: d.poNumber,
    generatedAt: d.generatedAt,
    content,
  });
}
