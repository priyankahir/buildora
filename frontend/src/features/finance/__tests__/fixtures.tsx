import type {
  AccountDto,
  BookingStatementDto,
  InvoiceSummaryDto,
  JournalEntryDto,
  PaymentDto,
  PaymentSummaryDto,
} from '@buildora/shared';
import { BOOKING_ID, PROJECT_ID, confirmedBooking } from '@/features/bookings/__tests__/fixtures';

export {
  apiError,
  json,
  renderWithProviders,
  workspaceWith,
  type FetchMock,
} from '@/features/customers/__tests__/fixtures';
export { BOOKING_ID, PROJECT_ID, confirmedBooking };

const ref = {
  booking: { id: BOOKING_ID, bookingNumber: 'BKG-00001' },
  customer: {
    id: '01900000-0000-7000-8000-0000000000c1',
    customerCode: 'CUS-00001',
    fullName: 'Ravi Patel',
  },
  project: { id: PROJECT_ID, code: 'SKY', name: 'Skyline Residency' },
};

export const INVOICE_ID = '01900000-0000-7000-8000-0000000000f1';
export const PAYMENT_ID = '01900000-0000-7000-8000-0000000000f2';
export const CASH_ACCOUNT_ID = '01900000-0000-7000-8000-0000000000a1';
export const BANK_ACCOUNT_ID = '01900000-0000-7000-8000-0000000000a2';

export const openInvoice: InvoiceSummaryDto = {
  id: INVOICE_ID,
  invoiceNumber: 'DN-00001',
  status: 'ISSUED',
  ...ref,
  issueDate: '2026-12-27',
  dueDate: '2027-01-10',
  total: '525000.00',
  paidAmount: '0.00',
  outstanding: '525000.00',
  overdue: false,
  createdAt: '2026-12-27T06:00:00.000Z',
};

export const paymentSummary: PaymentSummaryDto = {
  id: PAYMENT_ID,
  paymentNumber: 'PAY-00001',
  status: 'RECORDED',
  ...ref,
  amount: '100000.00',
  mode: 'CHEQUE',
  referenceNumber: '000123',
  paymentDate: '2026-12-27',
  receiptNumber: null,
  createdAt: '2026-12-27T06:00:00.000Z',
};

export const payment: PaymentDto = {
  ...paymentSummary,
  bankName: 'HDFC Bank',
  depositAccount: { id: BANK_ACCOUNT_ID, code: '1200', name: 'Bank account' },
  clearedDate: null,
  bouncedDate: null,
  statusReason: null,
  notes: null,
  allocatedAmount: '100000.00',
  unallocatedAmount: '0.00',
  allocations: [
    { invoiceId: INVOICE_ID, invoiceNumber: 'DN-00001', amount: '100000.00', reversed: false },
  ],
  receipt: null,
  recordedBy: { id: 'm1', name: 'Priya Shah' },
  reversedBy: null,
  version: 1,
};

export const statement: BookingStatementDto = {
  bookingId: BOOKING_ID,
  agreementValue: '5250000.00',
  demanded: '525000.00',
  received: '100000.00',
  unallocated: '0.00',
  outstanding: '425000.00',
  overdue: '0.00',
  balanceToCollect: '5150000.00',
  invoices: [openInvoice],
  payments: [{ ...paymentSummary, status: 'CLEARED', receiptNumber: 'RCT-00001' }],
};

export const depositAccounts: AccountDto[] = [
  {
    id: CASH_ACCOUNT_ID,
    code: '1100',
    name: 'Cash in hand',
    type: 'ASSET',
    parentId: null,
    systemKey: 'CASH',
    isDepositAccount: true,
    isActive: true,
    version: 1,
  },
  {
    id: BANK_ACCOUNT_ID,
    code: '1200',
    name: 'Bank account',
    type: 'ASSET',
    parentId: null,
    systemKey: 'BANK',
    isDepositAccount: true,
    isActive: true,
    version: 1,
  },
];

export const draftJournal: JournalEntryDto = {
  id: 'j1',
  entryNumber: null,
  entryDate: '2026-12-27',
  status: 'DRAFT',
  narration: 'Opening balance',
  sourceType: 'MANUAL',
  sourceId: null,
  reversalOf: null,
  reversedBy: null,
  totalDebit: '1000.00',
  totalCredit: '1000.00',
  createdBy: { id: 'm1', name: 'Priya Shah' },
  postedBy: null,
  postedAt: null,
  lines: [],
  version: 1,
  createdAt: '2026-12-27T06:00:00.000Z',
};
