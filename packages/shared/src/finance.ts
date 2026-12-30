import * as yup from 'yup';
import type { MemberRefDto } from './customers.js';
import { csv, isoDate, optionalText } from './projects.js';
import { moneyString, uuidString } from './validation.js';

// ─── Enumerations (mirrored by Postgres enums) ───────────────────────────────────

export const ACCOUNT_TYPES = ['ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE'] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

export const JOURNAL_STATUSES = ['DRAFT', 'POSTED', 'REVERSED'] as const;
export type JournalStatus = (typeof JOURNAL_STATUSES)[number];

export const JOURNAL_SOURCES = [
  'MANUAL',
  'INVOICE',
  'INVOICE_CANCEL',
  'PAYMENT',
  'PAYMENT_REVERSAL',
  'BOOKING_CANCEL',
  'REVERSAL',
  'VENDOR_BILL',
  'VENDOR_BILL_CANCEL',
  'VENDOR_PAYMENT',
  'VENDOR_PAYMENT_REVERSAL',
  'EXPENSE_CLAIM',
  'EXPENSE_REIMBURSEMENT',
] as const;
export type JournalSource = (typeof JOURNAL_SOURCES)[number];

export const INVOICE_STATUSES = ['DRAFT', 'ISSUED', 'PARTIALLY_PAID', 'PAID', 'CANCELLED'] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

export const PAYMENT_MODES = [
  'CASH',
  'CHEQUE',
  'NEFT',
  'RTGS',
  'IMPS',
  'UPI',
  'CARD',
  'OTHER',
] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number];

export const PAYMENT_STATUSES = ['RECORDED', 'CLEARED', 'BOUNCED', 'REVERSED'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const FISCAL_YEAR_STATUSES = ['OPEN', 'CLOSED'] as const;
export type FiscalYearStatus = (typeof FISCAL_YEAR_STATUSES)[number];

/**
 * Accounts every organization has (created automatically) and that automatic postings
 * use. Posting map (docs/BUSINESS_WORKFLOWS.md §3 — an accounting policy for the
 * customer's CA to confirm; no compliance claim):
 * - demand issued:   Dr CUSTOMER_RECEIVABLE / Cr CUSTOMER_ADVANCE (net) + GST_OUTPUT (GST)
 * - payment cleared: Dr deposit account / Cr CUSTOMER_RECEIVABLE (allocated) + CUSTOMER_DEPOSIT (rest)
 * - booking cancelled: open receivables reversed; paid advances → REFUND_PAYABLE + CANCELLATION_INCOME
 */
export const SYSTEM_ACCOUNTS = {
  CASH: { code: '1100', name: 'Cash in hand', type: 'ASSET', deposit: true },
  BANK: { code: '1200', name: 'Bank account', type: 'ASSET', deposit: true },
  CUSTOMER_RECEIVABLE: {
    code: '1300',
    name: 'Customer receivables',
    type: 'ASSET',
    deposit: false,
  },
  // Phase 7.5 payables.
  MATERIALS_INVENTORY: { code: '1400', name: 'Materials inventory', type: 'ASSET', deposit: false },
  GST_INPUT: { code: '1500', name: 'GST input credit', type: 'ASSET', deposit: false },
  CUSTOMER_ADVANCE: { code: '2100', name: 'Customer advances', type: 'LIABILITY', deposit: false },
  CUSTOMER_DEPOSIT: {
    code: '2150',
    name: 'Unallocated customer receipts',
    type: 'LIABILITY',
    deposit: false,
  },
  GST_OUTPUT: { code: '2200', name: 'GST payable', type: 'LIABILITY', deposit: false },
  REFUND_PAYABLE: {
    code: '2300',
    name: 'Refunds payable to customers',
    type: 'LIABILITY',
    deposit: false,
  },
  VENDOR_PAYABLE: { code: '2400', name: 'Payables to vendors', type: 'LIABILITY', deposit: false },
  TDS_PAYABLE: { code: '2500', name: 'TDS payable', type: 'LIABILITY', deposit: false },
  STAFF_REIMBURSEMENT_PAYABLE: {
    code: '2600',
    name: 'Reimbursements payable to staff',
    type: 'LIABILITY',
    deposit: false,
  },
  OWNERS_EQUITY: { code: '3100', name: "Owners' equity", type: 'EQUITY', deposit: false },
  SALES_REVENUE: {
    code: '4100',
    name: 'Revenue from sale of property',
    type: 'INCOME',
    deposit: false,
  },
  CANCELLATION_INCOME: {
    code: '4200',
    name: 'Cancellation charges',
    type: 'INCOME',
    deposit: false,
  },
  TRANSFER_FEE_INCOME: { code: '4300', name: 'Transfer fees', type: 'INCOME', deposit: false },
  GENERAL_EXPENSE: { code: '5100', name: 'General expenses', type: 'EXPENSE', deposit: false },
  TRAVEL_EXPENSE: { code: '5200', name: 'Travel & conveyance', type: 'EXPENSE', deposit: false },
  SITE_EXPENSE: { code: '5300', name: 'Site expenses', type: 'EXPENSE', deposit: false },
  PURCHASE_PRICE_VARIANCE: {
    code: '5400',
    name: 'Purchase price differences',
    type: 'EXPENSE',
    deposit: false,
  },
} as const satisfies Record<
  string,
  { code: string; name: string; type: AccountType; deposit: boolean }
>;
export type SystemAccountKey = keyof typeof SYSTEM_ACCOUNTS;

export const FINANCE_LABELS = {
  accountType: {
    ASSET: 'Asset',
    LIABILITY: 'Liability',
    EQUITY: 'Equity',
    INCOME: 'Income',
    EXPENSE: 'Expense',
  } satisfies Record<AccountType, string>,
  journalStatus: { DRAFT: 'Draft', POSTED: 'Posted', REVERSED: 'Reversed' } satisfies Record<
    JournalStatus,
    string
  >,
  journalSource: {
    MANUAL: 'Manual entry',
    INVOICE: 'Demand issued',
    INVOICE_CANCEL: 'Demand cancelled',
    PAYMENT: 'Payment received',
    PAYMENT_REVERSAL: 'Payment bounced / reversed',
    BOOKING_CANCEL: 'Booking cancelled',
    REVERSAL: 'Reversal',
    VENDOR_BILL: 'Vendor bill',
    VENDOR_BILL_CANCEL: 'Vendor bill cancelled',
    VENDOR_PAYMENT: 'Vendor payment',
    VENDOR_PAYMENT_REVERSAL: 'Vendor payment reversed',
    EXPENSE_CLAIM: 'Expense claim approved',
    EXPENSE_REIMBURSEMENT: 'Expense reimbursed',
  } satisfies Record<JournalSource, string>,
  invoiceStatus: {
    DRAFT: 'Draft',
    ISSUED: 'Issued',
    PARTIALLY_PAID: 'Partly paid',
    PAID: 'Paid',
    CANCELLED: 'Cancelled',
  } satisfies Record<InvoiceStatus, string>,
  paymentMode: {
    CASH: 'Cash',
    CHEQUE: 'Cheque',
    NEFT: 'NEFT',
    RTGS: 'RTGS',
    IMPS: 'IMPS',
    UPI: 'UPI',
    CARD: 'Card',
    OTHER: 'Other',
  } satisfies Record<PaymentMode, string>,
  paymentStatus: {
    RECORDED: 'Awaiting clearance',
    CLEARED: 'Cleared',
    BOUNCED: 'Bounced',
    REVERSED: 'Reversed',
  } satisfies Record<PaymentStatus, string>,
};

/** Cheques start RECORDED and clear later; other modes may be recorded as cleared. */
export const MODES_NEEDING_CLEARANCE: readonly PaymentMode[] = ['CHEQUE'];

// ─── Helpers ─────────────────────────────────────────────────────────────────────

const version = yup.number().integer().min(1).required();

const optionalUuid = () =>
  uuidString()
    .transform((v: string | undefined) => (v === '' ? null : v))
    .nullable()
    .default(null);

/** "1,250.50" → 125050 paise, so sums are exact. */
export function moneyToPaise(value: string | null | undefined): number {
  if (!value) return 0;
  const [whole = '0', fraction = ''] = value.replace(/,/g, '').split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0').slice(0, 2));
}

const positiveMoney = (message = 'Must be more than 0') =>
  moneyString()
    .required('Enter an amount')
    .test('positive', message, (v) => moneyToPaise(v) > 0);

// ─── Chart of accounts ───────────────────────────────────────────────────────────

export const accountInputSchema = yup.object({
  code: yup
    .string()
    .trim()
    .matches(/^[A-Za-z0-9.-]{1,20}$/, 'Letters, digits, dots and dashes (up to 20)')
    .required('Code is required'),
  name: yup.string().trim().min(2).max(120).required('Name is required'),
  type: yup.string().oneOf(ACCOUNT_TYPES).required(),
  parentId: optionalUuid(),
  isDepositAccount: yup.boolean().default(false),
  isActive: yup.boolean().default(true),
});
export type AccountInput = yup.InferType<typeof accountInputSchema>;
export const accountUpdateSchema = accountInputSchema.shape({ version });
export type AccountUpdateInput = yup.InferType<typeof accountUpdateSchema>;

// ─── Journals ────────────────────────────────────────────────────────────────────

export const journalLineInputSchema = yup.object({
  accountId: uuidString().required('Choose an account'),
  debit: moneyString().default('0'),
  credit: moneyString().default('0'),
  description: optionalText(300),
  projectId: optionalUuid(),
  customerId: optionalUuid(),
  bookingId: optionalUuid(),
});
export type JournalLineInput = yup.InferType<typeof journalLineInputSchema>;

export const MAX_JOURNAL_LINES = 100;

/** A manual journal draft: at least two lines, each one-sided, debits = credits. */
export const journalDraftSchema = yup.object({
  entryDate: isoDate().required('Enter the date'),
  narration: yup.string().trim().min(3).max(500).required('Describe the entry'),
  lines: yup
    .array(
      journalLineInputSchema
        .required()
        .test(
          'one-side',
          'Enter either a debit or a credit',
          (l) => moneyToPaise(l.debit) > 0 !== moneyToPaise(l.credit) > 0,
        ),
    )
    .min(2, 'Add at least two lines')
    .max(MAX_JOURNAL_LINES)
    .required()
    .test('balanced', 'Debits and credits must be equal', (lines) =>
      lines
        ? lines.reduce((s, l) => s + moneyToPaise(l.debit), 0) ===
          lines.reduce((s, l) => s + moneyToPaise(l.credit), 0)
        : true,
    ),
});
export type JournalDraftInput = yup.InferType<typeof journalDraftSchema>;
export const journalDraftUpdateSchema = journalDraftSchema.shape({ version });
export type JournalDraftUpdateInput = yup.InferType<typeof journalDraftUpdateSchema>;

export const journalVersionSchema = yup.object({ version });
export const journalReverseSchema = yup.object({
  /** Date of the reversing entry (defaults to today). */
  entryDate: isoDate().nullable().default(null),
  reason: yup.string().trim().min(3).max(300).required('Give a reason'),
  version,
});
export type JournalReverseInput = yup.InferType<typeof journalReverseSchema>;

export const journalListQuerySchema = yup.object({
  status: csv(JOURNAL_STATUSES),
  sourceType: csv(JOURNAL_SOURCES),
  from: isoDate().optional().nullable(),
  to: isoDate().optional().nullable(),
  accountId: uuidString().optional(),
  q: yup.string().trim().max(100).optional(),
  pageSize: yup.number().integer().min(1).max(100).default(25),
  cursor: uuidString().optional(),
});
export type JournalListQuery = yup.InferType<typeof journalListQuerySchema>;

export const ledgerQuerySchema = yup.object({
  accountId: uuidString().required('Choose an account'),
  from: isoDate().optional().nullable(),
  to: isoDate().optional().nullable(),
  projectId: uuidString().optional(),
});
export type LedgerQuery = yup.InferType<typeof ledgerQuerySchema>;

export const trialBalanceQuerySchema = yup.object({
  /** Balances up to and including this date (default today). */
  asOf: isoDate().optional().nullable(),
  projectId: uuidString().optional(),
});
export type TrialBalanceQuery = yup.InferType<typeof trialBalanceQuerySchema>;

// ─── Demands (invoices) ──────────────────────────────────────────────────────────

export const invoiceCreateSchema = yup.object({
  bookingId: uuidString().required('Choose the booking'),
  /** Instalments of that booking to demand (not yet demanded). */
  scheduleItemIds: yup
    .array(uuidString().required())
    .min(1, 'Choose at least one instalment')
    .max(40)
    .required(),
  dueDate: isoDate().required('Enter the due date'),
  notes: optionalText(1000),
});
export type InvoiceCreateInput = yup.InferType<typeof invoiceCreateSchema>;

export const invoiceIssueSchema = yup.object({
  /** Defaults to today. */
  issueDate: isoDate().nullable().default(null),
  version,
});
export type InvoiceIssueInput = yup.InferType<typeof invoiceIssueSchema>;

export const invoiceCancelSchema = yup.object({
  reason: yup.string().trim().min(3).max(500).required('Give a reason'),
  version,
});
export type InvoiceCancelInput = yup.InferType<typeof invoiceCancelSchema>;

export const invoiceListQuerySchema = yup.object({
  projectId: uuidString().optional(),
  bookingId: uuidString().optional(),
  customerId: uuidString().optional(),
  status: csv(INVOICE_STATUSES),
  /** Only issued, unpaid demands past their due date. */
  overdue: yup.boolean().default(false),
  q: yup.string().trim().max(100).optional(),
  pageSize: yup.number().integer().min(1).max(100).default(25),
  cursor: uuidString().optional(),
});
export type InvoiceListQuery = yup.InferType<typeof invoiceListQuerySchema>;

// ─── Payments ────────────────────────────────────────────────────────────────────

/** Header that makes POST /payments safe to retry. */
export const IDEMPOTENCY_KEY_HEADER = 'Idempotency-Key';

export const paymentRecordSchema = yup.object({
  bookingId: uuidString().required('Choose the booking'),
  amount: positiveMoney(),
  mode: yup.string().oneOf(PAYMENT_MODES).required('Choose how it was paid'),
  referenceNumber: optionalText(60),
  bankName: optionalText(100),
  paymentDate: isoDate().required('Enter the payment date'),
  depositAccountId: uuidString().required('Choose the bank or cash account'),
  /**
   * Record as already cleared (not allowed for cheques, which clear later). Defaults to
   * true for every mode except cheques.
   */
  cleared: yup.boolean().optional(),
  /**
   * How to apply the money to open demands of the booking. Omitted = oldest due first.
   * Anything not applied stays as an unallocated receipt of the booking.
   */
  allocations: yup
    .array(yup.object({ invoiceId: uuidString().required(), amount: positiveMoney() }))
    .max(40)
    .optional(),
  notes: optionalText(1000),
});
export type PaymentRecordInput = yup.InferType<typeof paymentRecordSchema>;

export const paymentClearSchema = yup.object({
  clearedDate: isoDate().required('Enter the clearing date'),
  version,
});
export type PaymentClearInput = yup.InferType<typeof paymentClearSchema>;

export const paymentBounceSchema = yup.object({
  bouncedDate: isoDate().required('Enter the date'),
  reason: yup.string().trim().min(3).max(500).required('Give a reason'),
  version,
});
export type PaymentBounceInput = yup.InferType<typeof paymentBounceSchema>;

export const paymentReverseSchema = yup.object({
  reason: yup.string().trim().min(3).max(500).required('Give a reason'),
  version,
});
export type PaymentReverseInput = yup.InferType<typeof paymentReverseSchema>;

export const paymentListQuerySchema = yup.object({
  projectId: uuidString().optional(),
  bookingId: uuidString().optional(),
  customerId: uuidString().optional(),
  status: csv(PAYMENT_STATUSES),
  mode: csv(PAYMENT_MODES),
  from: isoDate().optional().nullable(),
  to: isoDate().optional().nullable(),
  q: yup.string().trim().max(100).optional(),
  pageSize: yup.number().integer().min(1).max(100).default(25),
  cursor: uuidString().optional(),
});
export type PaymentListQuery = yup.InferType<typeof paymentListQuerySchema>;

// ─── DTOs ────────────────────────────────────────────────────────────────────────

export interface AccountDto {
  id: string;
  code: string;
  name: string;
  type: AccountType;
  parentId: string | null;
  systemKey: SystemAccountKey | null;
  isDepositAccount: boolean;
  isActive: boolean;
  version: number;
}

export interface FiscalYearDto {
  id: string;
  label: string;
  startDate: string;
  endDate: string;
  status: FiscalYearStatus;
  closedAt: string | null;
  closedBy: MemberRefDto | null;
}

export interface JournalLineDto {
  id: string;
  account: { id: string; code: string; name: string };
  debit: string;
  credit: string;
  description: string | null;
  project: { id: string; code: string } | null;
  customer: { id: string; customerCode: string; fullName: string } | null;
  booking: { id: string; bookingNumber: string } | null;
}

export interface JournalEntryDto {
  id: string;
  entryNumber: string | null;
  entryDate: string;
  status: JournalStatus;
  narration: string;
  sourceType: JournalSource;
  sourceId: string | null;
  reversalOf: { id: string; entryNumber: string | null } | null;
  reversedBy: { id: string; entryNumber: string | null } | null;
  totalDebit: string;
  totalCredit: string;
  createdBy: MemberRefDto;
  postedBy: MemberRefDto | null;
  postedAt: string | null;
  lines: JournalLineDto[];
  version: number;
  createdAt: string;
}

export interface LedgerRowDto {
  entryId: string;
  entryNumber: string;
  entryDate: string;
  narration: string;
  description: string | null;
  debit: string;
  credit: string;
  /** Running balance (debit-positive for assets/expenses, credit-positive otherwise). */
  balance: string;
}

export interface LedgerDto {
  account: AccountDto;
  openingBalance: string;
  rows: LedgerRowDto[];
  closingBalance: string;
  totalDebit: string;
  totalCredit: string;
}

export interface TrialBalanceRowDto {
  account: { id: string; code: string; name: string; type: AccountType };
  debit: string;
  credit: string;
}

export interface TrialBalanceDto {
  asOf: string;
  rows: TrialBalanceRowDto[];
  totalDebit: string;
  totalCredit: string;
}

export interface InvoiceItemDto {
  id: string;
  scheduleItemId: string | null;
  description: string;
  amount: string;
  gstAmount: string;
  total: string;
  paidAmount: string;
}

export interface InvoiceSummaryDto {
  id: string;
  invoiceNumber: string | null;
  status: InvoiceStatus;
  booking: { id: string; bookingNumber: string };
  customer: { id: string; customerCode: string; fullName: string };
  project: { id: string; code: string; name: string };
  issueDate: string | null;
  dueDate: string;
  total: string;
  paidAmount: string;
  /** total − paid (0 for drafts and cancelled demands). */
  outstanding: string;
  overdue: boolean;
  createdAt: string;
}

export interface InvoiceDto extends InvoiceSummaryDto {
  subtotal: string;
  gstAmount: string;
  notes: string | null;
  cancelReason: string | null;
  cancelledAt: string | null;
  items: InvoiceItemDto[];
  allocations: { paymentId: string; paymentNumber: string; amount: string; reversed: boolean }[];
  createdBy: MemberRefDto;
  issuedBy: MemberRefDto | null;
  version: number;
}

export interface PaymentSummaryDto {
  id: string;
  paymentNumber: string;
  status: PaymentStatus;
  booking: { id: string; bookingNumber: string };
  customer: { id: string; customerCode: string; fullName: string };
  project: { id: string; code: string; name: string };
  amount: string;
  mode: PaymentMode;
  referenceNumber: string | null;
  paymentDate: string;
  receiptNumber: string | null;
  createdAt: string;
}

export interface PaymentDto extends PaymentSummaryDto {
  bankName: string | null;
  depositAccount: { id: string; code: string; name: string };
  clearedDate: string | null;
  bouncedDate: string | null;
  statusReason: string | null;
  notes: string | null;
  /** Part of the amount applied to demands (active allocations only). */
  allocatedAmount: string;
  unallocatedAmount: string;
  allocations: {
    invoiceId: string;
    invoiceNumber: string | null;
    amount: string;
    reversed: boolean;
  }[];
  receipt: { id: string; receiptNumber: string; issuedAt: string } | null;
  recordedBy: MemberRefDto;
  reversedBy: MemberRefDto | null;
  version: number;
}

/** Money position of one booking (booking page "Account" card). */
export interface BookingStatementDto {
  bookingId: string;
  agreementValue: string;
  /** Issued (non-cancelled) demands. */
  demanded: string;
  /** Cleared payments. */
  received: string;
  /** Cleared payments not applied to any demand. */
  unallocated: string;
  /** Demanded − applied. */
  outstanding: string;
  overdue: string;
  /** Agreement value − received. */
  balanceToCollect: string;
  invoices: InvoiceSummaryDto[];
  payments: PaymentSummaryDto[];
}
