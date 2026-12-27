import * as yup from 'yup';
import type { MemberRefDto } from './customers.js';
import { csv, isoDate, optionalText, type ChargeType } from './projects.js';
import { moneyString, uuidString } from './validation.js';

// ─── Enumerations (mirrored by Postgres enums) ───────────────────────────────────

export const BOOKING_STATUSES = [
  'ON_HOLD',
  'PENDING_APPROVAL',
  'CONFIRMED',
  'AGREEMENT_SIGNED',
  'REGISTERED',
  'CANCELLED',
  'TRANSFERRED',
  'EXPIRED',
] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

/** At most one live booking per unit (database index `bookings_one_live_per_unit`). */
export const LIVE_BOOKING_STATUSES = [
  'ON_HOLD',
  'PENDING_APPROVAL',
  'CONFIRMED',
  'AGREEMENT_SIGNED',
  'REGISTERED',
] as const satisfies readonly BookingStatus[];

/** Sold bookings: price frozen, schedule generated, unit BOOKED or SOLD. */
export const SOLD_BOOKING_STATUSES = [
  'CONFIRMED',
  'AGREEMENT_SIGNED',
  'REGISTERED',
] as const satisfies readonly BookingStatus[];

export const PLAN_TRIGGERS = ['ON_BOOKING', 'DAYS_AFTER_BOOKING', 'ON_STAGE'] as const;
export type PlanTrigger = (typeof PLAN_TRIGGERS)[number];

export const SCHEDULE_ITEM_STATUSES = [
  'PENDING',
  'DEMANDED',
  'PARTIALLY_PAID',
  'PAID',
  'WAIVED',
  'CANCELLED',
] as const;
export type ScheduleItemStatus = (typeof SCHEDULE_ITEM_STATUSES)[number];

export type PriceComponentType = 'BASE' | ChargeType;

export const BOOKING_LABELS = {
  bookingStatus: {
    ON_HOLD: 'On hold',
    PENDING_APPROVAL: 'Pending approval',
    CONFIRMED: 'Confirmed',
    AGREEMENT_SIGNED: 'Agreement signed',
    REGISTERED: 'Registered',
    CANCELLED: 'Cancelled',
    TRANSFERRED: 'Transferred',
    EXPIRED: 'Hold expired',
  } satisfies Record<BookingStatus, string>,
  planTrigger: {
    ON_BOOKING: 'On booking',
    DAYS_AFTER_BOOKING: 'Days after booking',
    ON_STAGE: 'On reaching a stage',
  } satisfies Record<PlanTrigger, string>,
  scheduleStatus: {
    PENDING: 'Not yet due',
    DEMANDED: 'Demanded',
    PARTIALLY_PAID: 'Partly paid',
    PAID: 'Paid',
    WAIVED: 'Waived',
    CANCELLED: 'Cancelled',
  } satisfies Record<ScheduleItemStatus, string>,
};

// ─── Helpers ─────────────────────────────────────────────────────────────────────

const version = yup.number().integer().min(1).required();

const optionalUuid = () =>
  uuidString()
    .transform((v: string | undefined) => (v === '' ? null : v))
    .nullable()
    .default(null);

/** Plan percentages: NUMERIC(9,4), above 0 and at most 100. */
export const planPercentString = () =>
  yup
    .string()
    .transform((value: unknown, original: unknown) =>
      typeof original === 'number'
        ? String(original)
        : typeof value === 'string'
          ? value.trim()
          : value,
    )
    .matches(/^\d{1,3}(\.\d{1,4})?$/, {
      message: 'Enter a percentage with up to 4 decimals',
      excludeEmptyString: true,
    })
    .test(
      'range',
      'Must be above 0 and at most 100',
      (v) => !v || (Number(v) > 0 && Number(v) <= 100),
    )
    .required('Percentage is required');

/** "33.3333" → 333333 (ten-thousandths), so percentages add up exactly. */
export function percentToUnits(value: string): number {
  const [whole = '0', fraction = ''] = value.split('.');
  return Number(whole) * 10_000 + Number(fraction.padEnd(4, '0').slice(0, 4));
}

// ─── Payment plans ───────────────────────────────────────────────────────────────

export const planMilestoneInputSchema = yup.object({
  label: yup.string().trim().min(1).max(100).required('Name the instalment'),
  percentage: planPercentString(),
  trigger: yup.string().oneOf(PLAN_TRIGGERS).required(),
  /** Only for DAYS_AFTER_BOOKING (0–3650); ignored otherwise. */
  daysAfter: yup
    .number()
    .integer('Whole days only')
    .min(0)
    .max(3650)
    .nullable()
    .default(null)
    .when('trigger', {
      is: 'DAYS_AFTER_BOOKING',
      then: (s) => s.required('Enter the number of days'),
      otherwise: (s) => s.transform(() => null),
    }),
});
export type PlanMilestoneInput = yup.InferType<typeof planMilestoneInputSchema>;

export const MAX_PLAN_MILESTONES = 40;

export const paymentPlanInputSchema = yup.object({
  name: yup.string().trim().min(2).max(100).required('Name is required'),
  description: optionalText(500),
  /** null = every project. */
  projectId: optionalUuid(),
  isActive: yup.boolean().default(true),
  milestones: yup
    .array(planMilestoneInputSchema.required())
    .min(1, 'Add at least one instalment')
    .max(MAX_PLAN_MILESTONES)
    .required()
    .test('total-100', 'The instalments must add up to exactly 100%', (rows) =>
      rows ? rows.reduce((sum, r) => sum + percentToUnits(r.percentage), 0) === 1_000_000 : true,
    ),
});
export type PaymentPlanInput = yup.InferType<typeof paymentPlanInputSchema>;

export const paymentPlanUpdateSchema = paymentPlanInputSchema.shape({ version });
export type PaymentPlanUpdateInput = yup.InferType<typeof paymentPlanUpdateSchema>;

export const paymentPlanListQuerySchema = yup.object({
  /** Plans usable in this project (its own + organization-wide). */
  projectId: uuidString().optional(),
  includeInactive: yup.boolean().default(false),
});
export type PaymentPlanListQuery = yup.InferType<typeof paymentPlanListQuerySchema>;

// ─── Bookings ────────────────────────────────────────────────────────────────────

/** POST /bookings: put a temporary hold on a unit for a customer. */
export const bookingHoldSchema = yup.object({
  unitId: uuidString().required('Choose a unit'),
  customerId: uuidString().required('Choose the customer'),
  /** The lead this sale came from; it must be linked to the customer. */
  leadId: optionalUuid(),
  /** Defaults to you. */
  salesMemberId: optionalUuid(),
  notes: optionalText(1000),
});
export type BookingHoldInput = yup.InferType<typeof bookingHoldSchema>;

export const MAX_CO_APPLICANTS = 4;

const discountFields = {
  discountAmount: moneyString().default('0'),
  discountReason: optionalText(300),
};

export const bookingConfirmSchema = yup.object({
  paymentPlanId: uuidString().required('Choose a payment plan'),
  ...discountFields,
  /** Token amount received at booking (payments themselves arrive in Phase 6.4). */
  bookingAmount: moneyString()
    .transform((v: string) => (v === '' ? null : v))
    .nullable()
    .default(null),
  bookingAmountReference: optionalText(100),
  coApplicants: yup
    .array(
      yup.object({
        customerId: uuidString().required(),
        relation: optionalText(60),
      }),
    )
    .max(MAX_CO_APPLICANTS)
    .default([]),
  channelPartnerName: optionalText(150),
  version,
});
export type BookingConfirmInput = yup.InferType<typeof bookingConfirmSchema>;

/** GET /bookings/{id}/quote: price and schedule preview for the confirm screen. */
export const bookingQuoteQuerySchema = yup.object({
  paymentPlanId: uuidString().optional(),
  discountAmount: moneyString().default('0'),
});
export type BookingQuoteQuery = yup.InferType<typeof bookingQuoteQuerySchema>;

export const bookingDecisionSchema = yup.object({
  decision: yup
    .string()
    .oneOf(['APPROVED', 'REJECTED'] as const)
    .required(),
  /** Required when rejecting. */
  reason: optionalText(500),
  version,
});
export type BookingDecisionInput = yup.InferType<typeof bookingDecisionSchema>;

export const bookingAgreementSchema = yup.object({
  agreementDate: isoDate().required('Enter the agreement date'),
  agreementNumber: optionalText(60),
  version,
});
export type BookingAgreementInput = yup.InferType<typeof bookingAgreementSchema>;

export const bookingRegistrationSchema = yup.object({
  registrationDate: isoDate().required('Enter the registration date'),
  registrationNumber: optionalText(60),
  version,
});
export type BookingRegistrationInput = yup.InferType<typeof bookingRegistrationSchema>;

/** Release a hold (or a booking waiting for approval) without selling. */
export const bookingReleaseSchema = yup.object({
  reason: optionalText(500),
  version,
});
export type BookingReleaseInput = yup.InferType<typeof bookingReleaseSchema>;

export const bookingCancelSchema = yup.object({
  reason: yup.string().trim().min(3).max(500).required('Give a reason'),
  /** Kept from the amount paid (cancellation charges); the rest is refundable. */
  deductionAmount: moneyString().default('0'),
  version,
});
export type BookingCancelInput = yup.InferType<typeof bookingCancelSchema>;

export const bookingTransferSchema = yup.object({
  customerId: uuidString().required('Choose the new owner'),
  transferFee: moneyString().default('0'),
  reason: optionalText(500),
  version,
});
export type BookingTransferInput = yup.InferType<typeof bookingTransferSchema>;

export const bookingListQuerySchema = yup.object({
  projectId: uuidString().optional(),
  status: csv(BOOKING_STATUSES),
  customerId: uuidString().optional(),
  unitId: uuidString().optional(),
  /** Booking number, customer name or code, or unit number. */
  q: yup.string().trim().max(100).optional(),
  pageSize: yup.number().integer().min(1).max(100).default(25),
  cursor: uuidString().optional(),
});
export type BookingListQuery = yup.InferType<typeof bookingListQuerySchema>;

// ─── DTOs ────────────────────────────────────────────────────────────────────────

export interface PlanMilestoneDto {
  id: string;
  label: string;
  percentage: string;
  trigger: PlanTrigger;
  daysAfter: number | null;
}

export interface PaymentPlanDto {
  id: string;
  project: { id: string; code: string; name: string } | null;
  name: string;
  description: string | null;
  isActive: boolean;
  milestones: PlanMilestoneDto[];
  /** Bookings that used this plan (editing never changes them). */
  bookingCount: number;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface BookingUnitRefDto {
  id: string;
  unitNumber: string;
  buildingName: string;
  configuration: string | null;
}

export interface BookingCustomerRefDto {
  id: string;
  customerCode: string;
  fullName: string;
}

export interface BookingSummaryDto {
  id: string;
  bookingNumber: string;
  status: BookingStatus;
  project: { id: string; code: string; name: string };
  unit: BookingUnitRefDto;
  customer: BookingCustomerRefDto;
  salesMember: MemberRefDto | null;
  agreementValue: string | null;
  holdExpiresAt: string | null;
  confirmedAt: string | null;
  createdAt: string;
}

export interface BookingPriceComponentDto {
  componentType: PriceComponentType;
  label: string;
  amount: string;
  discountAmount: string;
  gstRate: string;
  gstAmount: string;
}

export interface BookingScheduleItemDto {
  id: string;
  label: string;
  percentage: string;
  trigger: PlanTrigger;
  daysAfter: number | null;
  dueDate: string | null;
  amount: string;
  gstAmount: string;
  /** amount + GST. */
  total: string;
  paidAmount: string;
  status: ScheduleItemStatus;
}

export interface BookingEventDto {
  id: string;
  fromStatus: BookingStatus | null;
  toStatus: BookingStatus;
  note: string | null;
  /** null = the system (e.g. an expired hold). */
  actor: MemberRefDto | null;
  createdAt: string;
}

export interface BookingDto extends BookingSummaryDto {
  lead: { id: string; fullName: string } | null;
  coApplicants: (BookingCustomerRefDto & { relation: string | null })[];
  channelPartnerName: string | null;
  listPrice: string | null;
  discountAmount: string;
  discountReason: string | null;
  gstAmount: string | null;
  bookingAmount: string | null;
  bookingAmountReference: string | null;
  paymentPlan: { id: string | null; name: string } | null;
  heldBy: MemberRefDto;
  confirmationRequestedAt: string | null;
  decidedBy: MemberRefDto | null;
  decidedAt: string | null;
  agreementDate: string | null;
  agreementNumber: string | null;
  registrationDate: string | null;
  registrationNumber: string | null;
  closedAt: string | null;
  transferredFrom: { id: string; bookingNumber: string } | null;
  transferredTo: { id: string; bookingNumber: string } | null;
  cancellation: {
    reason: string;
    amountPaid: string;
    deductionAmount: string;
    refundAmount: string;
    cancelledBy: MemberRefDto;
    createdAt: string;
  } | null;
  notes: string | null;
  priceComponents: BookingPriceComponentDto[];
  schedule: BookingScheduleItemDto[];
  events: BookingEventDto[];
  version: number;
  updatedAt: string;
}

export interface BookingQuoteDto {
  components: BookingPriceComponentDto[];
  listPrice: string;
  discountAmount: string;
  gstAmount: string;
  agreementValue: string;
  /** Preview of the instalments (due dates counted from today). Empty without a plan. */
  schedule: Omit<BookingScheduleItemDto, 'id' | 'paidAmount' | 'status'>[];
  /** Why confirmation would wait for approval (empty = confirms immediately). */
  approvalReasons: string[];
}
