import * as yup from 'yup';
import { csv, isoDate, isRealDate, optionalText } from './projects.js';
import type { LeadStatus } from './crm.js';
import { uuidString } from './validation.js';

// ─── Contact normalisation (used for duplicate detection) ───────────────────────

/**
 * Normalise a phone number to E.164 for duplicate detection. Indian numbers are the
 * default: "98123 45678", "098123-45678", "+91 98123 45678" and "919812345678" all
 * become "+919812345678". Numbers written with a leading "+" (or "00") keep their own
 * country code. Returns null when the input cannot be a phone number.
 */
export function normalizePhone(input: string | null | undefined): string | null {
  if (!input) return null;
  const trimmed = input.trim();
  const international = trimmed.startsWith('+') || trimmed.startsWith('00');
  let digits = trimmed.replace(/\D/g, '');
  if (trimmed.startsWith('00')) digits = digits.slice(2);
  if (!international) {
    if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
    if (digits.length === 10) digits = `91${digits}`;
  }
  if (digits.length < 8 || digits.length > 15 || digits.startsWith('0')) return null;
  return `+${digits}`;
}

/** Lower-cased, trimmed email for duplicate detection. */
export function normalizeEmail(input: string | null | undefined): string | null {
  const value = input?.trim().toLowerCase();
  return value ? value : null;
}

/** Required phone field: anything `normalizePhone` accepts, stored as typed (trimmed). */
export const phoneString = () =>
  yup
    .string()
    .trim()
    .max(20, 'Use at most 20 characters')
    .required('Phone number is required')
    .test('phone', 'Enter a valid phone number', (v) => !v || normalizePhone(v) !== null);

export const optionalPhoneString = () =>
  yup
    .string()
    .trim()
    .max(20, 'Use at most 20 characters')
    .transform((v: string) => (v === '' ? null : v))
    .test('phone', 'Enter a valid phone number', (v) => v == null || normalizePhone(v) !== null)
    .nullable()
    .default(null);

/**
 * Everyday addresses only. Yup's `.email()` follows the RFC and accepts characters such
 * as `?`, `&`, `=` and `#` in the local part, which would turn a `mailto:` link into
 * "victim?bcc=spy@evil.test"; nobody types those into a lead or customer form.
 */
const PLAIN_EMAIL =
  /^[A-Za-z0-9._%+'-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/;

export const optionalEmailString = () =>
  yup
    .string()
    .trim()
    .max(254)
    .transform((v: string) => (v === '' ? null : v))
    .email('Enter a valid email address')
    .matches(PLAIN_EMAIL, { message: 'Enter a valid email address', excludeEmptyString: true })
    .nullable()
    .default(null);

// ─── KYC numbers ────────────────────────────────────────────────────────────────

/** Indian PAN: 5 letters, 4 digits, 1 letter (e.g. ABCPE1234F). */
export const PAN_PATTERN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
/** Aadhaar: 12 digits, never starting with 0 or 1. Spaces/dashes are allowed when typing. */
export const AADHAAR_PATTERN = /^[2-9][0-9]{11}$/;

/** "ABCPE1234F" → "XXXXXX234F" (only the last 4 characters stay visible). */
export function maskPan(pan: string): string {
  return `XXXXXX${pan.slice(-4)}`;
}

/** "1234" → "XXXX-XXXX-1234". Only the last 4 Aadhaar digits are ever stored. */
export function maskAadhaarLast4(last4: string): string {
  return `XXXX-XXXX-${last4}`;
}

export const KYC_STATUSES = ['PENDING', 'VERIFIED', 'REJECTED'] as const;
export type KycStatus = (typeof KYC_STATUSES)[number];

export const CUSTOMER_LABELS = {
  kycStatus: {
    PENDING: 'Pending verification',
    VERIFIED: 'Verified',
    REJECTED: 'Rejected',
  } satisfies Record<KycStatus, string>,
} as const;

// ─── Schemas ────────────────────────────────────────────────────────────────────

const version = yup.number().integer().min(1).required();

export const customerInputSchema = yup.object({
  fullName: yup
    .string()
    .trim()
    .min(2, 'Use at least 2 characters')
    .max(150)
    .required('Name is required'),
  phone: phoneString(),
  alternatePhone: optionalPhoneString(),
  email: optionalEmailString(),
  dateOfBirth: isoDate().test(
    'past',
    'Date of birth must be in the past',
    (v) => v == null || (isRealDate(v) && v < new Date().toISOString().slice(0, 10)),
  ),
  occupation: optionalText(100),
  addressLine: optionalText(300),
  city: optionalText(100),
  state: optionalText(100),
  pincode: yup
    .string()
    .trim()
    .transform((v: string) => (v === '' ? null : v))
    .matches(/^\d{6}$/, { message: 'PIN code has 6 digits', excludeEmptyString: true })
    .nullable()
    .default(null),
  notes: optionalText(2000),
});
export type CustomerInput = yup.InferType<typeof customerInputSchema>;

export const customerUpdateSchema = customerInputSchema.shape({ version });
export type CustomerUpdateInput = yup.InferType<typeof customerUpdateSchema>;

export const customerListQuerySchema = yup.object({
  /** Name, customer code, phone or email. */
  q: yup.string().trim().max(100).optional(),
  kycStatus: csv(KYC_STATUSES),
  includeArchived: yup.boolean().default(false),
  pageSize: yup.number().integer().min(1).max(100).default(25),
  cursor: uuidString().optional(),
});
export type CustomerListQuery = yup.InferType<typeof customerListQuerySchema>;

/**
 * Record identity numbers. A field that is left out keeps its current value; null
 * removes it. Changing a number sends a verified KYC back to PENDING.
 */
export const kycInputSchema = yup.object({
  pan: yup
    .string()
    .trim()
    .uppercase()
    .transform((v: string) => (v === '' ? null : v))
    .matches(PAN_PATTERN, {
      message: 'PAN has 5 letters, 4 digits and 1 letter (e.g. ABCPE1234F)',
      excludeEmptyString: true,
    })
    .nullable()
    .optional(),
  aadhaar: yup
    .string()
    .transform((v: string) => (typeof v === 'string' ? v.replace(/[\s-]/g, '') : v))
    .transform((v: string) => (v === '' ? null : v))
    .matches(AADHAAR_PATTERN, {
      message: 'Aadhaar has 12 digits',
      excludeEmptyString: true,
    })
    .nullable()
    .optional(),
  /** Version of the KYC record you read; omit when no KYC record exists yet. */
  version: yup.number().integer().min(1).optional(),
});
export type KycInput = yup.InferType<typeof kycInputSchema>;

export const kycDecisionSchema = yup.object({
  decision: yup
    .string()
    .oneOf(['VERIFIED', 'REJECTED'] as const)
    .required(),
  reason: yup
    .string()
    .trim()
    .max(300)
    .when('decision', {
      is: 'REJECTED',
      then: (s) => s.required('Give a reason for rejecting'),
      otherwise: (s) => s.optional(),
    }),
  version,
});
export type KycDecisionInput = yup.InferType<typeof kycDecisionSchema>;

// ─── DTOs ───────────────────────────────────────────────────────────────────────

/** A member as shown next to records (owner, assignee, verifier …). */
export interface MemberRefDto {
  id: string;
  name: string;
}

export interface CustomerDto {
  id: string;
  customerCode: string;
  fullName: string;
  phone: string;
  alternatePhone: string | null;
  email: string | null;
  dateOfBirth: string | null;
  occupation: string | null;
  addressLine: string | null;
  city: string | null;
  state: string | null;
  pincode: string | null;
  notes: string | null;
  /** null when no KYC details have been recorded yet. */
  kycStatus: KycStatus | null;
  archivedAt: string | null;
  createdBy: MemberRefDto;
  version: number;
  createdAt: string;
}

/** KYC as everyone with customer.view sees it: masked numbers only. */
export interface CustomerKycDto {
  status: KycStatus;
  panMasked: string | null;
  aadhaarMasked: string | null;
  rejectionReason: string | null;
  verifiedBy: MemberRefDto | null;
  verifiedAt: string | null;
  version: number;
  updatedAt: string;
}

/** Full PAN, returned only by the audited reveal endpoint (customer.kyc.view). */
export interface CustomerKycRevealDto {
  pan: string | null;
}

export interface CustomerLeadRefDto {
  id: string;
  fullName: string;
  status: LeadStatus;
  projectName: string | null;
  /** False when the lead exists but you may not open it. */
  canView: boolean;
}

export interface CustomerDetailDto extends CustomerDto {
  kyc: CustomerKycDto | null;
  leads: CustomerLeadRefDto[];
}
