import * as yup from 'yup';
import type { MemberRefDto } from './customers.js';
import { optionalEmailString, optionalPhoneString, PAN_PATTERN } from './customers.js';
import { optionalText } from './projects.js';
import { uuidString } from './validation.js';

/**
 * Vendors & contractors (Phase 7.1). One list of businesses the organization pays: a
 * row can be a supplier (materials, services), a contractor (site work) or both.
 * `vendor.*` permissions cover suppliers, `contractor.*` permissions cover contractors.
 *
 * Bank details are where vendor payments will go, so a changed account is a classic fraud
 * route: every new or changed account waits until someone OTHER than the requester
 * approves it (`vendor.bank.approve`), the full number is stored only encrypted, and it
 * leaves the API only through the audited reveal.
 */

// ─── Identifiers ─────────────────────────────────────────────────────────────────

/** GSTIN: 2-digit state code, the PAN, entity number, "Z", check character. */
export const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
/** IFSC: 4 letters (bank), "0", 6 letters or digits (branch). */
export const IFSC_PATTERN = /^[A-Z]{4}0[A-Z0-9]{6}$/;
/** Indian bank account numbers: 9 to 18 digits. */
export const BANK_ACCOUNT_PATTERN = /^[0-9]{9,18}$/;

/** "1234" → "XXXXXX1234". Only the last 4 digits of an account are kept in clear. */
export function maskAccountLast4(last4: string): string {
  return `XXXXXX${last4}`;
}

export const VENDOR_KINDS = ['SUPPLIER', 'CONTRACTOR'] as const;
export type VendorKind = (typeof VENDOR_KINDS)[number];

export const BANK_ACCOUNT_STATUSES = [
  'PENDING',
  'ACTIVE',
  'REJECTED',
  'CANCELLED',
  'REPLACED',
] as const;
export type BankAccountStatus = (typeof BANK_ACCOUNT_STATUSES)[number];

export const VENDOR_LABELS = {
  kind: {
    SUPPLIER: 'Supplier',
    CONTRACTOR: 'Contractor',
  } satisfies Record<VendorKind, string>,
  bankStatus: {
    PENDING: 'Waiting for approval',
    ACTIVE: 'Active',
    REJECTED: 'Rejected',
    CANCELLED: 'Withdrawn',
    REPLACED: 'Replaced',
  } satisfies Record<BankAccountStatus, string>,
} as const;

// ─── Schemas ────────────────────────────────────────────────────────────────────

const version = yup.number().integer().min(1).required();

const upperCode = (pattern: RegExp, message: string) =>
  yup
    .string()
    .trim()
    .uppercase()
    .transform((v: string) => (v === '' ? null : v))
    .matches(pattern, { message, excludeEmptyString: true })
    .nullable()
    .default(null);

export const vendorInputSchema = yup.object({
  name: yup
    .string()
    .trim()
    .min(2, 'Use at least 2 characters')
    .max(150)
    .required('Name is required'),
  legalName: optionalText(200),
  isSupplier: yup.boolean().default(false),
  isContractor: yup
    .boolean()
    .default(false)
    .test(
      'one-kind',
      'Choose supplier, contractor or both',
      (v, ctx) => v === true || (ctx.parent as { isSupplier?: boolean }).isSupplier === true,
    ),
  /** What they supply or which trade they work in ("Cement & steel", "Electrical"). */
  category: optionalText(100),
  gstin: upperCode(GSTIN_PATTERN, 'GSTIN has 15 characters (e.g. 27ABCDE1234F1Z5)'),
  pan: upperCode(PAN_PATTERN, 'PAN has 5 letters, 4 digits and 1 letter (e.g. ABCDE1234F)'),
  contactName: optionalText(100),
  phone: optionalPhoneString(),
  email: optionalEmailString(),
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
  /** Days after the bill date by which the vendor expects payment. */
  paymentTermsDays: yup
    .number()
    .transform((v: number, original: unknown) => (original === '' ? null : v))
    .typeError('Enter a number of days')
    .integer('Use whole days')
    .min(0, 'Use 0 or more days')
    .max(365, 'Use at most 365 days')
    .nullable()
    .default(null),
  notes: optionalText(2000),
});
export type VendorInput = yup.InferType<typeof vendorInputSchema>;

export const vendorUpdateSchema = vendorInputSchema.shape({ version });
export type VendorUpdateInput = yup.InferType<typeof vendorUpdateSchema>;

export const vendorListQuerySchema = yup.object({
  /** Name, vendor code, GSTIN, contact name or category. */
  q: yup.string().trim().max(100).optional(),
  kind: yup.string().oneOf(VENDOR_KINDS).optional(),
  /** Only vendors with a bank account change waiting for approval. */
  bankPending: yup.boolean().default(false),
  includeArchived: yup.boolean().default(false),
  pageSize: yup.number().integer().min(1).max(100).default(25),
  cursor: uuidString().optional(),
});
export type VendorListQuery = yup.InferType<typeof vendorListQuerySchema>;

/** A new or changed bank account. It waits for approval before payments may use it. */
export const vendorBankAccountInputSchema = yup.object({
  accountHolderName: yup
    .string()
    .trim()
    .min(2, 'Use at least 2 characters')
    .max(150)
    .required('Account holder name is required'),
  bankName: yup
    .string()
    .trim()
    .min(2, 'Use at least 2 characters')
    .max(100)
    .required('Bank name is required'),
  branch: optionalText(100),
  ifsc: yup
    .string()
    .trim()
    .uppercase()
    .matches(IFSC_PATTERN, 'IFSC has 11 characters (e.g. HDFC0001234)')
    .required('IFSC is required'),
  accountNumber: yup
    .string()
    .transform((v: string) => (typeof v === 'string' ? v.replace(/[\s-]/g, '') : v))
    .matches(BANK_ACCOUNT_PATTERN, 'Account number has 9 to 18 digits')
    .required('Account number is required'),
});
export type VendorBankAccountInput = yup.InferType<typeof vendorBankAccountInputSchema>;

export const vendorBankDecisionSchema = yup.object({
  decision: yup
    .string()
    .oneOf(['APPROVE', 'REJECT'] as const)
    .required(),
  reason: yup
    .string()
    .trim()
    .max(300)
    .when('decision', {
      is: 'REJECT',
      then: (s) => s.required('Give a reason for rejecting'),
      otherwise: (s) => s.optional(),
    }),
  version,
});
export type VendorBankDecisionInput = yup.InferType<typeof vendorBankDecisionSchema>;

export const vendorBankCancelSchema = yup.object({ version });
export type VendorBankCancelInput = yup.InferType<typeof vendorBankCancelSchema>;

// ─── DTOs ───────────────────────────────────────────────────────────────────────

/** Bank account as everyone who can see the vendor sees it: masked number only. */
export interface VendorBankAccountDto {
  id: string;
  accountHolderName: string;
  bankName: string;
  branch: string | null;
  ifsc: string;
  accountMasked: string;
  status: BankAccountStatus;
  requestedBy: MemberRefDto;
  requestedAt: string;
  decidedBy: MemberRefDto | null;
  decidedAt: string | null;
  rejectionReason: string | null;
  version: number;
}

export interface VendorDto {
  id: string;
  vendorCode: string;
  name: string;
  legalName: string | null;
  isSupplier: boolean;
  isContractor: boolean;
  category: string | null;
  gstin: string | null;
  pan: string | null;
  contactName: string | null;
  phone: string | null;
  email: string | null;
  addressLine: string | null;
  city: string | null;
  state: string | null;
  pincode: string | null;
  paymentTermsDays: number | null;
  notes: string | null;
  /** The approved account payments go to (masked), or null. */
  activeBankAccount: Pick<VendorBankAccountDto, 'bankName' | 'ifsc' | 'accountMasked'> | null;
  /** Whether a new or changed account is waiting for approval. */
  bankChangePending: boolean;
  archivedAt: string | null;
  createdBy: MemberRefDto;
  version: number;
  createdAt: string;
}

export interface VendorDetailDto extends VendorDto {
  /** Every account ever entered, newest first (pending, active and history). */
  bankAccounts: VendorBankAccountDto[];
}

/** The full account number, only from the audited reveal (`vendor.bank.approve`). */
export interface VendorBankRevealDto {
  accountNumber: string;
}

/** The kinds of a vendor, for permission checks. */
export function vendorKinds(v: { isSupplier: boolean; isContractor: boolean }): VendorKind[] {
  const kinds: VendorKind[] = [];
  if (v.isSupplier) kinds.push('SUPPLIER');
  if (v.isContractor) kinds.push('CONTRACTOR');
  return kinds;
}
