import type {
  Column as PdfColumn,
  Content,
  TableCell,
  TDocumentDefinitions,
} from 'pdfmake/interfaces.js';

/**
 * Building blocks shared by every generated PDF: the letterhead, money and date formats,
 * label/value grids, tables, the footer and signature blocks. Text is always passed as
 * plain strings (pdfmake never interprets it), so names and notes cannot change layout.
 */

export const COLORS = {
  text: '#1f2937',
  muted: '#6b7280',
  rule: '#d1d5db',
  band: '#f3f4f6',
  accent: '#1e3a5f',
  danger: '#b91c1c',
} as const;

// ─── Formats ─────────────────────────────────────────────────────────────────────

/** "1250000.5" → "12,50,000.50" (Indian grouping, exact: works on the string, never floats). */
export function indianNumber(amount: string): string {
  const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(amount.trim());
  if (!m) throw new Error('Not a money amount');
  const [, sign = '', whole = '0', fraction = ''] = m;
  const digits = whole.replace(/^0+(?=\d)/, '');
  const last3 = digits.slice(-3);
  const rest = digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `${sign}${rest ? `${rest},` : ''}${last3}.${fraction.padEnd(2, '0')}`;
}

/** "₹ 12,50,000.00". */
export const inr = (amount: string) => `₹ ${indianNumber(amount)}`;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-12-30" (a calendar date) → "30 Dec 2026". */
export function calendarDate(isoDate: string | null | undefined): string {
  if (!isoDate) return '—';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (!m) return isoDate;
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1] ?? m[2]} ${m[1]}`;
}

/** A moment shown as an Indian calendar date (Asia/Kolkata, UTC+05:30, no DST). */
export function indiaDate(when: Date): string {
  const ist = new Date(when.getTime() + 330 * 60_000);
  return calendarDate(ist.toISOString().slice(0, 10));
}

/** Joins the non-empty parts with a separator. */
export const joinParts = (parts: (string | null | undefined)[], sep = ', ') =>
  parts.filter((p): p is string => Boolean(p?.trim())).join(sep);

// ─── Letterhead ──────────────────────────────────────────────────────────────────

export interface Letterhead {
  name: string;
  legalName: string | null;
  gstin: string | null;
  addressLine: string | null;
  city: string | null;
  state: string | null;
  pincode: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  reraNumber: string | null;
  bankAccountName: string | null;
  bankName: string | null;
  bankAccountNumber: string | null;
  bankIfsc: string | null;
  bankBranch: string | null;
  letterFooter: string | null;
  /** `data:image/png;base64,…` (read by the server from private storage), or null. */
  logoDataUrl: string | null;
}

export function letterheadBlock(l: Letterhead): Content {
  const address = joinParts([
    l.addressLine,
    joinParts([l.city, l.state]),
    l.pincode ? `PIN ${l.pincode}` : null,
  ]);
  const contact = joinParts([l.phone ? `Phone ${l.phone}` : null, l.email, l.website], '  ·  ');
  const ids = joinParts(
    [l.gstin ? `GSTIN ${l.gstin}` : null, l.reraNumber ? `RERA ${l.reraNumber}` : null],
    '  ·  ',
  );
  const details: Content[] = [
    { text: l.legalName ?? l.name, fontSize: 15, bold: true, color: COLORS.accent },
  ];
  if (l.legalName && l.legalName !== l.name) {
    details.push({ text: l.name, color: COLORS.muted });
  }
  if (address) details.push({ text: address, color: COLORS.muted, margin: [0, 2, 0, 0] });
  if (contact) details.push({ text: contact, color: COLORS.muted });
  if (ids) details.push({ text: ids, color: COLORS.muted });
  return {
    stack: [
      {
        columns: [
          ...(l.logoDataUrl
            ? [{ image: l.logoDataUrl, fit: [84, 56] as [number, number], width: 96 }]
            : []),
          { stack: details, width: '*' },
        ],
        columnGap: 12,
      },
      rule(8, 12),
    ],
  };
}

/** Printable width of an A4 page with the shell's margins (595 − 48 − 48). */
export const CONTENT_WIDTH = 499;

/** A horizontal line `width` points long (full content width by default). */
export function rule(
  top = 6,
  bottom = 6,
  color: string = COLORS.rule,
  width: number = CONTENT_WIDTH,
): Content {
  return {
    canvas: [{ type: 'line', x1: 0, y1: 0, x2: width, y2: 0, lineWidth: 0.75, lineColor: color }],
    margin: [0, top, 0, bottom],
  };
}

/** Document title band ("PAYMENT RECEIPT") with an optional tag on the right ("DUPLICATE"). */
export function titleBand(title: string, tag?: { text: string; color?: string }): Content {
  return {
    table: {
      widths: ['*', 'auto'],
      body: [
        [
          { text: title, bold: true, fontSize: 12, color: COLORS.accent, margin: [6, 5, 0, 5] },
          tag
            ? {
                text: tag.text,
                bold: true,
                fontSize: 10,
                color: tag.color ?? COLORS.accent,
                alignment: 'right',
                margin: [0, 6, 6, 5],
              }
            : { text: '' },
        ],
      ],
    },
    layout: { fillColor: COLORS.band, hLineWidth: () => 0, vLineWidth: () => 0 },
    margin: [0, 0, 0, 10],
  };
}

export function sectionHeading(text: string): Content {
  return { text, bold: true, fontSize: 10.5, color: COLORS.accent, margin: [0, 10, 0, 4] };
}

/** Two-column label/value grid (rows with an empty value are left out). */
export function fieldGrid(rows: [string, string | null | undefined][], labelWidth = 130): Content {
  const body: TableCell[][] = rows
    .filter(([, v]) => v !== null && v !== undefined && v !== '')
    .map(([label, value]) => [{ text: label, color: COLORS.muted }, { text: value ?? '' }]);
  if (body.length === 0) return { text: '' };
  return {
    table: { widths: [labelWidth, '*'], body },
    layout: 'noBorders',
    margin: [0, 0, 0, 4],
  };
}

/** Two field grids side by side. */
export function twoColumns(left: Content, right: Content): Content {
  return { columns: [left, right], columnGap: 18 };
}

export interface Column {
  header: string;
  width: number | '*' | 'auto';
  align?: 'left' | 'right' | 'center';
}

/** A bordered data table with a shaded header row and optional bold total rows. */
export function dataTable(columns: Column[], rows: string[][], totals: string[][] = []): Content {
  const header: TableCell[] = columns.map((c) => ({
    text: c.header,
    bold: true,
    fillColor: COLORS.band,
    alignment: c.align ?? 'left',
  }));
  const cell = (value: string, i: number, bold = false): TableCell => ({
    text: value,
    bold,
    alignment: columns[i]?.align ?? 'left',
  });
  return {
    table: {
      headerRows: 1,
      // Never leave the header alone at the bottom of a page.
      keepWithHeaderRows: 1,
      widths: columns.map((c) => c.width),
      body: [
        header,
        ...rows.map((r) => r.map((v, i) => cell(v, i))),
        ...totals.map((r) => r.map((v, i) => cell(v, i, true))),
      ],
    },
    layout: {
      hLineWidth: () => 0.5,
      vLineWidth: () => 0.5,
      hLineColor: () => COLORS.rule,
      vLineColor: () => COLORS.rule,
      paddingTop: () => 3,
      paddingBottom: () => 3,
    },
    margin: [0, 0, 0, 6],
  };
}

/** Bank details for payments (shown only when the organization filled them in). */
export function bankDetails(l: Letterhead): Content | null {
  if (!l.bankAccountNumber && !l.bankName) return null;
  return {
    stack: [
      sectionHeading('Bank details for payment'),
      fieldGrid([
        ['Account name', l.bankAccountName ?? l.legalName ?? l.name],
        ['Bank', l.bankName],
        ['Account number', l.bankAccountNumber],
        ['IFSC', l.bankIfsc],
        ['Branch', l.bankBranch],
      ]),
    ],
  };
}

/** "For {organization}" with a signature line on the right. */
export function signatureBlock(l: Letterhead, signatory = 'Authorised signatory'): Content {
  return {
    columns: [
      { text: '', width: '*' },
      {
        width: 200,
        stack: [
          { text: `For ${l.legalName ?? l.name}`, bold: true, margin: [0, 0, 0, 34] },
          rule(0, 2, COLORS.text, 200),
          { text: signatory, color: COLORS.muted },
        ],
      },
    ],
    margin: [0, 24, 0, 0],
    unbreakable: true,
  };
}

/** A line `width` points long for a person to sign by hand, with a caption. */
export function signatureLine(caption: string, width: number): PdfColumn {
  return {
    width,
    stack: [
      { text: ' ', margin: [0, 0, 0, 26] },
      rule(0, 2, COLORS.text, width),
      { text: caption, color: COLORS.muted },
    ],
  };
}

/** The organization's own footer text (terms), when set. */
export function letterFooterText(l: Letterhead): Content | null {
  if (!l.letterFooter) return null;
  return { text: l.letterFooter, fontSize: 8, color: COLORS.muted, margin: [0, 14, 0, 0] };
}

/**
 * The page skeleton every document uses: page footer with the reference, the generation
 * note and page numbers; optional diagonal watermark (e.g. "VOID").
 */
export function documentShell(input: {
  title: string;
  reference: string;
  generatedAt: Date;
  content: Content[];
  watermark?: string;
}): TDocumentDefinitions {
  return {
    info: {
      title: input.title,
      subject: input.reference,
      creator: 'Buildora',
      producer: 'Buildora',
    },
    content: input.content,
    ...(input.watermark
      ? { watermark: { text: input.watermark, color: COLORS.danger, opacity: 0.12, bold: true } }
      : {}),
    footer: (currentPage: number, pageCount: number) => ({
      columns: [
        {
          text: `${input.reference} · Computer-generated on ${indiaDate(input.generatedAt)}`,
          color: COLORS.muted,
          fontSize: 7.5,
        },
        {
          text: `Page ${currentPage} of ${pageCount}`,
          alignment: 'right',
          color: COLORS.muted,
          fontSize: 7.5,
        },
      ],
      margin: [48, 18, 48, 0],
    }),
  };
}
