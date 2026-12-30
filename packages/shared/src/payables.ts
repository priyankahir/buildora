import * as yup from 'yup';
import type { ApprovalRequestDto } from './approvals.js';
import type { MemberRefDto } from './customers.js';
import { PAYMENT_MODES, type PaymentMode } from './finance.js';
import { GST_RATES, type GstRate, type ProcurementItemRef } from './procurement.js';
import { isoDate, optionalText } from './projects.js';
import {
  moneyString,
  percentString,
  quantityString,
  unitCostString,
  uuidString,
} from './validation.js';

/**
 * Payables (Phase 7.5): vendor bills, vendor payments and staff expense claims, all posted
 * to the general ledger.
 *
 * - A bill against a purchase order bills goods that were received and not billed yet, at
 *   the order's rate and GST (three-way match: order, receipt, bill). A matched bill posts
 *   at once; a different rate or GST goes through the approvals engine (`VENDOR_BILL`)
 *   first. A direct bill (no order: services, rent, utilities) goes to expense accounts and
 *   always through approval.
 *   Posting: Dr materials inventory (received value at the order rate) ± purchase price
 *   difference, Dr GST input credit, Cr payable to the vendor (total − TDS), Cr TDS payable.
 * - TDS (tax deducted at source) is optional per bill: a section and a rate on the taxable
 *   value. The vendor is owed the total minus TDS.
 * - A vendor payment pays one or more posted bills of one vendor. It always goes through
 *   approval (`VENDOR_PAYMENT`), then is marked as paid with the bank reference, which posts
 *   Dr payable to the vendor, Cr bank/cash. Bank transfers go only to the vendor's approved
 *   (ACTIVE) bank account. A paid payment can be reversed (bounced, wrong transfer).
 * - An expense claim is submitted by a member, approved (`EXPENSE_CLAIM`; posts Dr expense,
 *   Cr reimbursements payable to staff), then reimbursed from bank or cash.
 *
 * Money NUMERIC(18,2), quantities NUMERIC(18,3), rates NUMERIC(18,4): all strings.
 */

export const BILL_KINDS = ['PURCHASE_ORDER', 'DIRECT'] as const;
export type BillKind = (typeof BILL_KINDS)[number];

export const BILL_STATUSES = [
  'PENDING_APPROVAL',
  'POSTED',
  'PARTIALLY_PAID',
  'PAID',
  'REJECTED',
  'CANCELLED',
] as const;
export type BillStatus = (typeof BILL_STATUSES)[number];

/** Bills that count against the order (quantities billed) and can still be paid. */
export const OPEN_BILL_STATUSES: readonly BillStatus[] = [
  'PENDING_APPROVAL',
  'POSTED',
  'PARTIALLY_PAID',
  'PAID',
];
export const PAYABLE_BILL_STATUSES: readonly BillStatus[] = ['POSTED', 'PARTIALLY_PAID'];

export const VENDOR_PAYMENT_STATUSES = [
  'PENDING_APPROVAL',
  'APPROVED',
  'PAID',
  'REJECTED',
  'CANCELLED',
  'REVERSED',
] as const;
export type VendorPaymentStatus = (typeof VENDOR_PAYMENT_STATUSES)[number];

/** Payments whose allocations hold the bill amount (so it cannot be paid twice). */
export const HOLDING_PAYMENT_STATUSES: readonly VendorPaymentStatus[] = [
  'PENDING_APPROVAL',
  'APPROVED',
  'PAID',
];

/** Modes that send money to the vendor's bank account (need its ACTIVE account). */
export const BANK_TRANSFER_MODES: readonly PaymentMode[] = ['NEFT', 'RTGS', 'IMPS'];

export const EXPENSE_CLAIM_STATUSES = [
  'PENDING_APPROVAL',
  'APPROVED',
  'REIMBURSED',
  'REJECTED',
  'CANCELLED',
] as const;
export type ExpenseClaimStatus = (typeof EXPENSE_CLAIM_STATUSES)[number];

export const EXPENSE_CATEGORIES = [
  'TRAVEL',
  'LOCAL_CONVEYANCE',
  'FUEL',
  'LODGING',
  'FOOD',
  'SITE_EXPENSE',
  'COMMUNICATION',
  'OFFICE_SUPPLIES',
  'OTHER',
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

/** Which system account each claim category is posted to. */
export const EXPENSE_CATEGORY_ACCOUNT = {
  TRAVEL: 'TRAVEL_EXPENSE',
  LOCAL_CONVEYANCE: 'TRAVEL_EXPENSE',
  FUEL: 'TRAVEL_EXPENSE',
  LODGING: 'TRAVEL_EXPENSE',
  FOOD: 'TRAVEL_EXPENSE',
  SITE_EXPENSE: 'SITE_EXPENSE',
  COMMUNICATION: 'GENERAL_EXPENSE',
  OFFICE_SUPPLIES: 'GENERAL_EXPENSE',
  OTHER: 'GENERAL_EXPENSE',
} as const satisfies Record<ExpenseCategory, string>;

/** Income-tax sections for TDS on vendor bills (filing returns is out of scope). */
export const TDS_SECTIONS = ['194C', '194J', '194I', '194H', '194Q', 'OTHER'] as const;
export type TdsSection = (typeof TDS_SECTIONS)[number];

export const MAX_BILL_LINES = 50;
export const MAX_PAYMENT_BILLS = 50;
export const MAX_CLAIM_LINES = 50;

export const PAYABLES_LABELS = {
  billKind: {
    PURCHASE_ORDER: 'Against purchase order',
    DIRECT: 'Direct (no order)',
  } satisfies Record<BillKind, string>,
  billStatus: {
    PENDING_APPROVAL: 'Waiting for approval',
    POSTED: 'Unpaid',
    PARTIALLY_PAID: 'Partly paid',
    PAID: 'Paid',
    REJECTED: 'Rejected',
    CANCELLED: 'Cancelled',
  } satisfies Record<BillStatus, string>,
  paymentStatus: {
    PENDING_APPROVAL: 'Waiting for approval',
    APPROVED: 'Approved, to pay',
    PAID: 'Paid',
    REJECTED: 'Rejected',
    CANCELLED: 'Cancelled',
    REVERSED: 'Reversed',
  } satisfies Record<VendorPaymentStatus, string>,
  claimStatus: {
    PENDING_APPROVAL: 'Waiting for approval',
    APPROVED: 'Approved, to reimburse',
    REIMBURSED: 'Reimbursed',
    REJECTED: 'Rejected',
    CANCELLED: 'Withdrawn',
  } satisfies Record<ExpenseClaimStatus, string>,
  expenseCategory: {
    TRAVEL: 'Travel',
    LOCAL_CONVEYANCE: 'Local conveyance',
    FUEL: 'Fuel',
    LODGING: 'Lodging',
    FOOD: 'Food',
    SITE_EXPENSE: 'Site expense',
    COMMUNICATION: 'Phone & internet',
    OFFICE_SUPPLIES: 'Office supplies',
    OTHER: 'Other',
  } satisfies Record<ExpenseCategory, string>,
  tdsSection: {
    '194C': '194C · Contractors',
    '194J': '194J · Professional / technical fees',
    '194I': '194I · Rent',
    '194H': '194H · Commission',
    '194Q': '194Q · Purchase of goods',
    OTHER: 'Other section',
  } satisfies Record<TdsSection, string>,
} as const;

// ─── Schemas ────────────────────────────────────────────────────────────────────

const version = yup.number().integer().min(1).required();

const optionalDate = () =>
  isoDate()
    .transform((v: unknown) => (v === '' ? null : v))
    .nullable()
    .default(null);

const optionalId = () =>
  uuidString()
    .transform((v: unknown) => (v === '' ? null : v))
    .nullable()
    .default(null);

const positiveMoney = (required: string) =>
  moneyString()
    .required(required)
    .test('positive', 'Must be more than 0', (v) => v === undefined || Number(v) > 0);

const gstRate = () =>
  yup.string().oneOf(GST_RATES, 'Choose a GST rate').required('Choose a GST rate');

const lines = <T extends yup.AnyObject>(schema: yup.ObjectSchema<T>, max: number, key?: string) =>
  yup
    .array(schema.required())
    .min(1, 'Add at least one line')
    .max(max, `Use at most ${max} lines`)
    .test('unique', 'Each item may appear only once', (rows) => {
      if (!key) return true;
      const ids = (rows ?? []).map((r) => (r as Record<string, unknown>)[key]);
      return new Set(ids).size === ids.length;
    })
    .required();

/** Fields every bill has: the supplier's invoice, dates and TDS. */
const billHeader = {
  /** The supplier's own invoice number (unique per vendor among bills not cancelled). */
  supplierInvoiceNumber: yup
    .string()
    .trim()
    .min(1, 'Enter the supplier’s invoice number')
    .max(50)
    .required('Enter the supplier’s invoice number'),
  invoiceDate: isoDate().required('Enter the invoice date'),
  dueDate: optionalDate(),
  tdsSection: yup
    .string()
    .transform((v: unknown) => (v === '' ? null : v))
    .nullable()
    .oneOf([...TDS_SECTIONS, null], 'Choose a TDS section')
    .default(null),
  tdsRate: percentString()
    .transform((v: unknown) => (v === '' || v === undefined || v === null ? '0' : v))
    .default('0')
    .test('max-tds', 'At most 30%', (v) => Number(v ?? 0) <= 30),
  notes: optionalText(500),
};

const tdsConsistent = <S extends yup.AnyObjectSchema>(schema: S): S =>
  schema
    .test('tds-rate', 'Enter the TDS rate for this section', function (v) {
      const r = v as { tdsSection: string | null; tdsRate: string };
      if (r.tdsSection && Number(r.tdsRate) <= 0) {
        return this.createError({ path: 'tdsRate', message: 'Enter the TDS rate' });
      }
      if (!r.tdsSection && Number(r.tdsRate) > 0) {
        return this.createError({ path: 'tdsSection', message: 'Choose the TDS section' });
      }
      return true;
    })
    .test('due-date', 'Cannot be before the invoice date', function (v) {
      const r = v as { invoiceDate?: string; dueDate: string | null };
      if (r.dueDate && r.invoiceDate && r.dueDate < r.invoiceDate) {
        return this.createError({ path: 'dueDate', message: 'Cannot be before the invoice date' });
      }
      return true;
    }) as S;

/** A bill for goods received against a purchase order (three-way match). */
export const purchaseBillInputSchema = tdsConsistent(
  yup.object({
    purchaseOrderId: uuidString().required('Choose a purchase order'),
    ...billHeader,
    lines: lines(
      yup.object({
        orderLineId: uuidString().required(),
        quantity: quantityString()
          .required('Enter a quantity')
          .test('positive', 'Must be more than 0', (v) => v === undefined || Number(v) > 0),
        /** As invoiced, per unit before GST. Different from the order → needs approval. */
        rate: unitCostString()
          .required('Enter a rate')
          .test('positive', 'Must be more than 0', (v) => v === undefined || Number(v) > 0),
        gstRate: gstRate(),
      }),
      MAX_BILL_LINES,
      'orderLineId',
    ),
  }),
);
export type PurchaseBillInput = yup.InferType<typeof purchaseBillInputSchema>;

/** A bill without a purchase order: services, rent, utilities (always approved first). */
export const directBillInputSchema = tdsConsistent(
  yup.object({
    vendorId: uuidString().required('Choose a vendor'),
    /** Project the cost belongs to; null = the organization. */
    projectId: optionalId(),
    ...billHeader,
    lines: lines(
      yup.object({
        description: yup
          .string()
          .trim()
          .min(2, 'Describe the line')
          .max(200)
          .required('Describe the line'),
        /** An active expense account. */
        accountId: uuidString().required('Choose an expense account'),
        /** Taxable value (before GST). */
        amount: positiveMoney('Enter the amount'),
        gstRate: gstRate(),
      }),
      MAX_BILL_LINES,
    ),
  }),
);
export type DirectBillInput = yup.InferType<typeof directBillInputSchema>;

export const payablesListQuerySchema = yup.object({
  status: yup.string().optional(),
  vendorId: uuidString().optional(),
  q: yup.string().trim().max(100).optional(),
  pageSize: yup.number().integer().min(1).max(100).default(25),
  cursor: uuidString().optional(),
});
export type PayablesListQuery = yup.InferType<typeof payablesListQuerySchema>;

export const payablesReasonSchema = yup.object({
  reason: yup.string().trim().min(3, 'Give a reason').max(300).required('Give a reason'),
  version,
});
export type PayablesReasonInput = yup.InferType<typeof payablesReasonSchema>;

export const payablesVersionSchema = yup.object({ version });
export type PayablesVersionInput = yup.InferType<typeof payablesVersionSchema>;

export const vendorPaymentInputSchema = yup.object({
  vendorId: uuidString().required('Choose a vendor'),
  mode: yup
    .string()
    .oneOf(PAYMENT_MODES, 'Choose how it is paid')
    .required('Choose how it is paid'),
  /** The bank or cash account the money leaves from. */
  paidFromAccountId: uuidString().required('Choose the account it is paid from'),
  notes: optionalText(500),
  allocations: yup
    .array(
      yup
        .object({
          billId: uuidString().required(),
          amount: positiveMoney('Enter the amount'),
        })
        .required(),
    )
    .min(1, 'Choose at least one bill')
    .max(MAX_PAYMENT_BILLS, `Pay at most ${MAX_PAYMENT_BILLS} bills at once`)
    .test('unique', 'Each bill may appear only once', (rows) => {
      const ids = (rows ?? []).map((r) => r.billId);
      return new Set(ids).size === ids.length;
    })
    .required(),
});
export type VendorPaymentInput = yup.InferType<typeof vendorPaymentInputSchema>;

/** The money went: the date and the bank reference (UTR, cheque number). */
export const vendorPaymentPaidSchema = yup.object({
  paymentDate: isoDate().required('Enter the payment date'),
  referenceNumber: optionalText(60),
  version,
});
export type VendorPaymentPaidInput = yup.InferType<typeof vendorPaymentPaidSchema>;

export const expenseClaimInputSchema = yup.object({
  title: yup
    .string()
    .trim()
    .min(3, 'Give the claim a title')
    .max(150)
    .required('Give the claim a title'),
  /** The project the spending was for; null = office / general. */
  projectId: optionalId(),
  notes: optionalText(500),
  lines: lines(
    yup.object({
      expenseDate: isoDate().required('Enter the date'),
      category: yup
        .string()
        .oneOf(EXPENSE_CATEGORIES, 'Choose a category')
        .required('Choose a category'),
      description: yup
        .string()
        .trim()
        .min(2, 'Describe the expense')
        .max(200)
        .required('Describe the expense'),
      amount: positiveMoney('Enter the amount'),
    }),
    MAX_CLAIM_LINES,
  ),
});
export type ExpenseClaimInput = yup.InferType<typeof expenseClaimInputSchema>;

export const reimbursementInputSchema = yup.object({
  paidFromAccountId: uuidString().required('Choose the account it is paid from'),
  mode: yup
    .string()
    .oneOf(PAYMENT_MODES, 'Choose how it is paid')
    .required('Choose how it is paid'),
  paymentDate: isoDate().required('Enter the payment date'),
  referenceNumber: optionalText(60),
  version,
});
export type ReimbursementInput = yup.InferType<typeof reimbursementInputSchema>;

export const expenseClaimListQuerySchema = yup.object({
  status: yup.string().optional(),
  /** Only my own claims (everyone may list their own). */
  mine: yup.boolean().default(false),
  q: yup.string().trim().max(100).optional(),
  pageSize: yup.number().integer().min(1).max(100).default(25),
  cursor: uuidString().optional(),
});
export type ExpenseClaimListQuery = yup.InferType<typeof expenseClaimListQuerySchema>;

// ─── DTOs ───────────────────────────────────────────────────────────────────────

export interface VendorRefDto {
  id: string;
  vendorCode: string;
  name: string;
}

export interface AccountRefDto {
  id: string;
  code: string;
  name: string;
}

export interface JournalRefDto {
  id: string;
  entryNumber: string | null;
}

export interface VendorBillDto {
  id: string;
  billNumber: string;
  kind: BillKind;
  status: BillStatus;
  vendor: VendorRefDto;
  supplierInvoiceNumber: string;
  invoiceDate: string;
  dueDate: string | null;
  purchaseOrder: { id: string; poNumber: string } | null;
  project: { id: string; name: string } | null;
  taxableValue: string;
  gstAmount: string;
  total: string;
  tdsSection: TdsSection | null;
  tdsRate: string;
  tdsAmount: string;
  /** What the vendor is owed: total − TDS. */
  payableAmount: string;
  paidAmount: string;
  /** Payable − paid − held by payments not yet paid. */
  outstandingAmount: string;
  createdBy: MemberRefDto;
  createdAt: string;
  version: number;
}

export interface VendorBillLineDto {
  id: string;
  lineNo: number;
  orderLineId: string | null;
  item: ProcurementItemRef | null;
  description: string | null;
  account: AccountRefDto | null;
  quantity: string | null;
  rate: string | null;
  /** The purchase order's rate (when billed against an order). */
  orderRate: string | null;
  orderGstRate: GstRate | null;
  gstRate: GstRate;
  taxableValue: string;
  gstAmount: string;
}

export interface BillPaymentRefDto {
  id: string;
  paymentNumber: string;
  status: VendorPaymentStatus;
  paymentDate: string | null;
  amount: string;
}

export interface VendorBillDetailDto extends VendorBillDto {
  lines: VendorBillLineDto[];
  notes: string | null;
  /** Why it needed approval (rate or GST differs from the order, or no order). */
  approvalReason: string | null;
  approval: ApprovalRequestDto | null;
  journal: JournalRefDto | null;
  cancellationJournal: JournalRefDto | null;
  rejectionReason: string | null;
  cancelReason: string | null;
  payments: BillPaymentRefDto[];
}

export interface VendorPaymentDto {
  id: string;
  paymentNumber: string;
  status: VendorPaymentStatus;
  vendor: VendorRefDto;
  mode: PaymentMode;
  paidFrom: AccountRefDto;
  /** The vendor's ACTIVE bank account at the time (bank transfers only), masked. */
  bankAccount: { bankName: string; ifsc: string; accountLast4: string } | null;
  amount: string;
  paymentDate: string | null;
  referenceNumber: string | null;
  createdBy: MemberRefDto;
  createdAt: string;
  version: number;
}

export interface VendorPaymentDetailDto extends VendorPaymentDto {
  notes: string | null;
  allocations: {
    bill: { id: string; billNumber: string; supplierInvoiceNumber: string };
    amount: string;
  }[];
  approval: ApprovalRequestDto | null;
  paidBy: MemberRefDto | null;
  paidAt: string | null;
  reversedBy: MemberRefDto | null;
  statusReason: string | null;
  journal: JournalRefDto | null;
  reversalJournal: JournalRefDto | null;
}

export interface ExpenseClaimDto {
  id: string;
  claimNumber: string;
  status: ExpenseClaimStatus;
  title: string;
  project: { id: string; name: string } | null;
  claimant: MemberRefDto;
  total: string;
  createdAt: string;
  version: number;
}

export interface ExpenseClaimLineDto {
  id: string;
  lineNo: number;
  expenseDate: string;
  category: ExpenseCategory;
  description: string;
  amount: string;
}

export interface ExpenseClaimDetailDto extends ExpenseClaimDto {
  lines: ExpenseClaimLineDto[];
  notes: string | null;
  approval: ApprovalRequestDto | null;
  journal: JournalRefDto | null;
  reimbursement: {
    paymentDate: string;
    mode: PaymentMode;
    referenceNumber: string | null;
    paidFrom: AccountRefDto;
    paidBy: MemberRefDto;
    journal: JournalRefDto | null;
  } | null;
  rejectionReason: string | null;
}
