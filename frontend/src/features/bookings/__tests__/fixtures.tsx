import type {
  BookingDto,
  BookingQuoteDto,
  BookingSummaryDto,
  PaymentPlanDto,
} from '@buildora/shared';

export {
  apiError,
  calls,
  json,
  OWNER,
  renderWithProviders,
  workspaceWith,
  type FetchMock,
} from '@/features/customers/__tests__/fixtures';

export const BOOKING_ID = '01900000-0000-7000-8000-0000000000b1';
export const PROJECT_ID = '01900000-0000-7000-8000-0000000000a1';
export const PLAN_ID = '01900000-0000-7000-8000-0000000000e1';

export const summary: BookingSummaryDto = {
  id: BOOKING_ID,
  bookingNumber: 'BKG-00001',
  status: 'ON_HOLD',
  project: { id: PROJECT_ID, code: 'SKY', name: 'Skyline Residency' },
  unit: {
    id: '01900000-0000-7000-8000-0000000000d1',
    unitNumber: 'A-1203',
    buildingName: 'Tower A',
    configuration: '3BHK',
  },
  customer: {
    id: '01900000-0000-7000-8000-0000000000c1',
    customerCode: 'CUS-00001',
    fullName: 'Ravi Patel',
  },
  salesMember: { id: 'm1', name: 'Priya Shah' },
  agreementValue: null,
  // Far in the future so the countdown never runs out during a test run.
  holdExpiresAt: '2099-01-01T06:00:00.000Z',
  confirmedAt: null,
  createdAt: '2026-12-27T06:00:00.000Z',
};

export const booking: BookingDto = {
  ...summary,
  lead: null,
  coApplicants: [],
  channelPartnerName: null,
  listPrice: null,
  discountAmount: '0.00',
  discountReason: null,
  gstAmount: null,
  bookingAmount: null,
  bookingAmountReference: null,
  paymentPlan: null,
  heldBy: { id: 'm1', name: 'Priya Shah' },
  confirmationRequestedAt: null,
  decidedBy: null,
  decidedAt: null,
  agreementDate: null,
  agreementNumber: null,
  registrationDate: null,
  registrationNumber: null,
  closedAt: null,
  transferredFrom: null,
  transferredTo: null,
  cancellation: null,
  notes: null,
  priceComponents: [],
  schedule: [],
  events: [
    {
      id: 'e1',
      fromStatus: null,
      toStatus: 'ON_HOLD',
      note: null,
      actor: { id: 'm1', name: 'Priya Shah' },
      createdAt: '2026-12-27T06:00:00.000Z',
    },
  ],
  version: 1,
  updatedAt: '2026-12-27T06:00:00.000Z',
};

export const confirmedBooking: BookingDto = {
  ...booking,
  status: 'CONFIRMED',
  holdExpiresAt: null,
  confirmedAt: '2026-12-27T07:00:00.000Z',
  listPrice: '5000000.00',
  gstAmount: '250000.00',
  agreementValue: '5250000.00',
  paymentPlan: { id: PLAN_ID, name: 'Construction linked' },
  priceComponents: [
    {
      componentType: 'BASE',
      label: 'Base price',
      amount: '5000000.00',
      discountAmount: '0.00',
      gstRate: '5.00',
      gstAmount: '250000.00',
    },
  ],
  schedule: [
    {
      id: 's1',
      label: 'Booking amount',
      percentage: '10',
      trigger: 'ON_BOOKING',
      daysAfter: null,
      dueDate: '2026-12-27',
      amount: '500000.00',
      gstAmount: '25000.00',
      total: '525000.00',
      paidAmount: '0.00',
      status: 'PENDING',
    },
    {
      id: 's2',
      label: 'On possession',
      percentage: '90',
      trigger: 'ON_STAGE',
      daysAfter: null,
      dueDate: null,
      amount: '4500000.00',
      gstAmount: '225000.00',
      total: '4725000.00',
      paidAmount: '0.00',
      status: 'PENDING',
    },
  ],
  version: 3,
};

export const plan: PaymentPlanDto = {
  id: PLAN_ID,
  project: null,
  name: 'Construction linked',
  description: null,
  isActive: true,
  milestones: [
    {
      id: 'pm1',
      label: 'Booking amount',
      percentage: '10',
      trigger: 'ON_BOOKING',
      daysAfter: null,
    },
    { id: 'pm2', label: 'On possession', percentage: '90', trigger: 'ON_STAGE', daysAfter: null },
  ],
  bookingCount: 2,
  version: 1,
  createdAt: '2026-12-27T05:00:00.000Z',
  updatedAt: '2026-12-27T05:00:00.000Z',
};

export const quote = (approvalReasons: string[] = []): BookingQuoteDto => ({
  components: confirmedBooking.priceComponents,
  listPrice: '5000000.00',
  discountAmount: '0.00',
  gstAmount: '250000.00',
  agreementValue: '5250000.00',
  schedule: [],
  approvalReasons,
});

export const page = (data: unknown[]) =>
  ({ data, meta: { pageSize: 25, hasMore: false, nextCursor: null } }) as const;
