import * as yup from 'yup';
import type { MemberRefDto } from './customers.js';
import { optionalText } from './projects.js';
import { uuidString } from './validation.js';

/**
 * Phase 6.5 — file storage, attachments, generated PDFs and the organization letterhead.
 *
 * Files are private. Upload: request a ticket → send the bytes (local driver: PUT through the
 * API; S3: presigned POST straight to the bucket) → complete (server checks size and magic
 * bytes, runs the scanner) → AVAILABLE. Downloads use short-lived signed URLs issued only after
 * the same permission checks as the record the file belongs to.
 */

// ─── Enumerations (mirrored by Postgres enums) ───────────────────────────────────

/** What a stored file belongs to. Extended by later phases (legal, construction …). */
export const DOCUMENT_ENTITY_TYPES = [
  'PAYMENT',
  'ORGANIZATION',
  'VENDOR_BILL',
  'EXPENSE_CLAIM',
] as const;
export type DocumentEntityType = (typeof DOCUMENT_ENTITY_TYPES)[number];

/** Purpose of a file on its entity. */
export const DOCUMENT_CATEGORIES = [
  'PAYMENT_PROOF',
  'ORGANIZATION_LOGO',
  'VENDOR_BILL_COPY',
  'EXPENSE_RECEIPT',
] as const;
export type DocumentCategory = (typeof DOCUMENT_CATEGORIES)[number];

/**
 * PENDING_UPLOAD → (bytes arrive, complete) → AVAILABLE, or REJECTED (wrong size, signature or
 * scan verdict). Deleted files are soft-deleted (deletedAt) and never served again.
 */
export const DOCUMENT_STATUSES = ['PENDING_UPLOAD', 'AVAILABLE', 'REJECTED'] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

export const RECEIPT_COPY_TYPES = ['ORIGINAL', 'DUPLICATE'] as const;
export type ReceiptCopyType = (typeof RECEIPT_COPY_TYPES)[number];

export const RECEIPT_PRINT_CHANNELS = ['DOWNLOAD', 'EMAIL'] as const;
export type ReceiptPrintChannel = (typeof RECEIPT_PRINT_CHANNELS)[number];

// ─── Upload rules (the server enforces them; the UI uses them for early feedback) ─

export const UPLOAD_CONTENT_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;
export type UploadContentType = (typeof UPLOAD_CONTENT_TYPES)[number];

export const UPLOAD_EXTENSIONS: Record<UploadContentType, readonly string[]> = {
  'application/pdf': ['pdf'],
  'image/jpeg': ['jpg', 'jpeg'],
  'image/png': ['png'],
  'image/webp': ['webp'],
};

export interface UploadRule {
  contentTypes: readonly UploadContentType[];
  maxBytes: number;
  /** Most files of this category one entity may hold (AVAILABLE + PENDING_UPLOAD). */
  maxPerEntity: number;
}

const MB = 1024 * 1024;

export const UPLOAD_RULES: Record<DocumentCategory, UploadRule> = {
  PAYMENT_PROOF: { contentTypes: UPLOAD_CONTENT_TYPES, maxBytes: 10 * MB, maxPerEntity: 10 },
  // PDFs embed the logo: images only (pdfmake reads JPEG and PNG; WebP is not supported).
  ORGANIZATION_LOGO: {
    contentTypes: ['image/jpeg', 'image/png'],
    maxBytes: 2 * MB,
    maxPerEntity: 1,
  },
  // The supplier's invoice (scan or PDF) on a vendor bill.
  VENDOR_BILL_COPY: { contentTypes: UPLOAD_CONTENT_TYPES, maxBytes: 10 * MB, maxPerEntity: 5 },
  // Bills and tickets behind an expense claim.
  EXPENSE_RECEIPT: { contentTypes: UPLOAD_CONTENT_TYPES, maxBytes: 10 * MB, maxPerEntity: 20 },
};

/** Which entity type each category attaches to. */
export const CATEGORY_ENTITY: Record<DocumentCategory, DocumentEntityType> = {
  PAYMENT_PROOF: 'PAYMENT',
  ORGANIZATION_LOGO: 'ORGANIZATION',
  VENDOR_BILL_COPY: 'VENDOR_BILL',
  EXPENSE_RECEIPT: 'EXPENSE_CLAIM',
};

/** No path separators, reserved characters or control characters (U+0000–U+001F). */
export function isPlainFileName(name: string): boolean {
  for (const ch of name) {
    if (ch.charCodeAt(0) < 0x20 || '\\/:*?"<>|'.includes(ch)) return false;
  }
  return name.length > 0;
}

/** The file's extension (lower case, no dot) or null. */
export function fileExtension(fileName: string): string | null {
  const m = /\.([A-Za-z0-9]{1,10})$/.exec(fileName.trim());
  return m ? (m[1] ?? '').toLowerCase() : null;
}

/** Client- and server-side pre-check; returns a message or null when the file is acceptable. */
export function checkUpload(
  category: DocumentCategory,
  file: { name: string; type: string; size: number },
): string | null {
  const rule = UPLOAD_RULES[category];
  const type = file.type as UploadContentType;
  if (!rule.contentTypes.includes(type)) {
    const allowed = rule.contentTypes.flatMap((t) => UPLOAD_EXTENSIONS[t]).join(', ');
    return `This file type is not allowed. Use ${allowed.toUpperCase()}.`;
  }
  const ext = fileExtension(file.name);
  if (!ext || !UPLOAD_EXTENSIONS[type].includes(ext)) {
    return 'The file name does not match its type.';
  }
  if (file.size <= 0) return 'The file is empty.';
  if (file.size > rule.maxBytes) {
    return `The file is too large (maximum ${Math.round(rule.maxBytes / MB)} MB).`;
  }
  return null;
}

// ─── Requests ────────────────────────────────────────────────────────────────────

/** POST /organization/documents/upload-url */
export const uploadRequestSchema = yup.object({
  category: yup.string().oneOf(DOCUMENT_CATEGORIES).required(),
  /** The record the file belongs to (required); ignored for ORGANIZATION_LOGO (the current org). */
  entityId: uuidString()
    .nullable()
    .default(null)
    .when('category', {
      is: (c: string) => c !== 'ORGANIZATION_LOGO',
      then: (s) => s.required('Choose the record this file belongs to'),
    }),
  fileName: yup
    .string()
    .trim()
    .min(1)
    .max(200)
    // No path separators or control characters; the stored key never uses the name.
    .test('plain-name', 'Use a plain file name', (v) => !v || isPlainFileName(v))
    .required(),
  contentType: yup.string().oneOf(UPLOAD_CONTENT_TYPES).required(),
  sizeBytes: yup
    .number()
    .integer()
    .min(1)
    .max(50 * MB)
    .required(),
});
export type UploadRequestInput = yup.InferType<typeof uploadRequestSchema>;

/** GET /organization/documents?entityType=&entityId=&category= */
export const documentListQuerySchema = yup.object({
  entityType: yup.string().oneOf(DOCUMENT_ENTITY_TYPES).required(),
  entityId: uuidString().required(),
  category: yup.string().oneOf(DOCUMENT_CATEGORIES).optional(),
});
export type DocumentListQuery = yup.InferType<typeof documentListQuerySchema>;

/**
 * GET /organization/documents/{id}/download-url?inline=1 — `inline` asks for a link that
 * displays in the browser (e.g. the logo in an <img>). Honoured for images only; every
 * other file is always served as an attachment.
 */
export const downloadUrlQuerySchema = yup.object({
  inline: yup.boolean().default(false),
});
export type DownloadUrlQuery = yup.InferType<typeof downloadUrlQuerySchema>;

// ─── Responses ───────────────────────────────────────────────────────────────────

/**
 * How to send the bytes.
 * - `api-put`: PUT the raw file to `url` through the API client (cookies + CSRF + org header),
 *   with `Content-Type` = the declared type. Local development driver.
 * - `s3-post`: multipart POST to `url` with `fields` first and the file last as `file`;
 *   no cookies, no API headers. Production S3 driver.
 */
export type UploadTicketDto =
  | { documentId: string; method: 'api-put'; url: string; expiresAt: string }
  | {
      documentId: string;
      method: 's3-post';
      url: string;
      fields: Record<string, string>;
      expiresAt: string;
    };

export interface DocumentDto {
  id: string;
  entityType: DocumentEntityType;
  entityId: string;
  category: DocumentCategory;
  fileName: string;
  contentType: UploadContentType;
  sizeBytes: number;
  status: DocumentStatus;
  /** Why the file was rejected (shown to the uploader). */
  rejectionReason: string | null;
  uploadedBy: MemberRefDto;
  createdAt: string;
}

/** GET /organization/documents/{id}/download-url — a signed link valid for a few minutes. */
export interface DownloadUrlDto {
  url: string;
  expiresAt: string;
}

// ─── Organization letterhead (used on every PDF) ─────────────────────────────────

const PINCODE = /^[1-9][0-9]{5}$/;
const IFSC = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const PHONE = /^[0-9+()\-\s]{6,20}$/;

const upperOptional = (re: RegExp, message: string) =>
  yup
    .string()
    .trim()
    .uppercase()
    .transform((v: string) => (v === '' ? null : v))
    .matches(re, { message, excludeEmptyString: true })
    .nullable()
    .default(null);

/** PUT /organization/profile — the letterhead and bank details printed on PDFs. */
export const organizationProfileSchema = yup.object({
  addressLine: optionalText(300),
  city: optionalText(100),
  state: optionalText(100),
  pincode: yup
    .string()
    .trim()
    .transform((v: string) => (v === '' ? null : v))
    .matches(PINCODE, { message: 'Enter a 6-digit PIN code', excludeEmptyString: true })
    .nullable()
    .default(null),
  phone: yup
    .string()
    .trim()
    .transform((v: string) => (v === '' ? null : v))
    .matches(PHONE, { message: 'Enter a valid phone number', excludeEmptyString: true })
    .nullable()
    .default(null),
  email: yup
    .string()
    .trim()
    .lowercase()
    .transform((v: string) => (v === '' ? null : v))
    .email('Enter a valid email')
    .max(254)
    .nullable()
    .default(null),
  website: optionalText(200),
  /** RERA registration shown on letters (free text; one org may have several). */
  reraNumber: optionalText(100),
  bankAccountName: optionalText(200),
  bankName: optionalText(200),
  bankAccountNumber: yup
    .string()
    .trim()
    .transform((v: string) => (v === '' ? null : v))
    .matches(/^[0-9]{6,20}$/, { message: 'Use 6–20 digits', excludeEmptyString: true })
    .nullable()
    .default(null),
  bankIfsc: upperOptional(IFSC, 'Enter a valid IFSC (e.g. HDFC0001234)'),
  bankBranch: optionalText(200),
  /** Printed at the foot of demand and allotment letters (terms, notes). */
  letterFooter: optionalText(2000),
  version: yup.number().integer().min(0).required(),
});
export type OrganizationProfileInput = yup.InferType<typeof organizationProfileSchema>;

export interface OrganizationProfileDto {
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
  /** The current AVAILABLE logo (ORGANIZATION_LOGO document), if any. */
  logo: DocumentDto | null;
  /** 0 until the profile is first saved. */
  version: number;
}

// ─── Receipts ────────────────────────────────────────────────────────────────────

/** POST /organization/finance/payments/{id}/receipt/email */
export const receiptEmailSchema = yup.object({
  /** Defaults to the customer's email; an explicit address overrides it. */
  to: yup
    .string()
    .trim()
    .lowercase()
    .transform((v: string) => (v === '' ? null : v))
    .email('Enter a valid email')
    .max(254)
    .nullable()
    .default(null),
});
export type ReceiptEmailInput = yup.InferType<typeof receiptEmailSchema>;

export interface ReceiptPrintDto {
  copyType: ReceiptCopyType;
  channel: ReceiptPrintChannel;
  printedBy: MemberRefDto;
  printedAt: string;
}

// ─── Amount in words (Indian numbering) ──────────────────────────────────────────

const ONES = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function belowHundred(n: number): string {
  if (n < 20) return ONES[n] ?? '';
  const t = TENS[Math.floor(n / 10)] ?? '';
  return n % 10 ? `${t} ${ONES[n % 10] ?? ''}` : t;
}

function belowThousand(n: number): string {
  const h = Math.floor(n / 100);
  const rest = n % 100;
  const parts: string[] = [];
  if (h) parts.push(`${ONES[h] ?? ''} Hundred`);
  if (rest) parts.push(belowHundred(rest));
  return parts.join(' ');
}

/** Whole rupees in Indian words: 1250000 → "Twelve Lakh Fifty Thousand". BigInt-safe. */
function rupeesInWords(value: bigint): string {
  if (value === 0n) return 'Zero';
  const parts: string[] = [];
  const crore = value / 10_000_000n;
  let rest = value % 10_000_000n;
  if (crore > 0n) parts.push(`${rupeesInWords(crore)} Crore`);
  const lakh = Number(rest / 100_000n);
  rest %= 100_000n;
  const thousand = Number(rest / 1_000n);
  const below = Number(rest % 1_000n);
  if (lakh) parts.push(`${belowHundred(lakh)} Lakh`);
  if (thousand) parts.push(`${belowHundred(thousand)} Thousand`);
  if (below) parts.push(belowThousand(below));
  return parts.join(' ');
}

/**
 * A money string ("1250000.50") in words, Indian style:
 * "Twelve Lakh Fifty Thousand Rupees and Fifty Paise Only". Exact (no floats).
 */
export function amountInWordsIndian(amount: string): string {
  const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(amount.trim().replace(/,/g, ''));
  if (!m) throw new Error('Not a money amount');
  const rupees = BigInt(m[2] ?? '0');
  const paise = Number((m[3] ?? '').padEnd(2, '0') || '0');
  const sign = m[1] === '-' ? 'Minus ' : '';
  const r = `${rupeesInWords(rupees)} ${rupees === 1n ? 'Rupee' : 'Rupees'}`;
  return paise ? `${sign}${r} and ${belowHundred(paise)} Paise Only` : `${sign}${r} Only`;
}
