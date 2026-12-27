import * as yup from 'yup';
import {
  customerInputSchema,
  optionalEmailString,
  phoneString,
  type MemberRefDto,
} from './customers.js';
import { csv, isRealDate, optionalText, UNIT_TYPES, type UnitType } from './projects.js';
import { moneyString, uuidString } from './validation.js';

// ─── Enumerations (mirrored by Postgres enums) ───────────────────────────────────

/** docs/BUSINESS_WORKFLOWS.md §1.1. WON is set only by the booking workflow (6.3). */
export const LEAD_STATUSES = [
  'NEW',
  'CONTACTED',
  'QUALIFIED',
  'SITE_VISIT_SCHEDULED',
  'SITE_VISIT_DONE',
  'NEGOTIATION',
  'WON',
  'LOST',
] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

/** Statuses a person may set by hand (WON comes from a confirmed booking). */
export const MANUAL_LEAD_STATUSES = [
  'NEW',
  'CONTACTED',
  'QUALIFIED',
  'SITE_VISIT_SCHEDULED',
  'SITE_VISIT_DONE',
  'NEGOTIATION',
  'LOST',
] as const satisfies readonly LeadStatus[];
export type ManualLeadStatus = (typeof MANUAL_LEAD_STATUSES)[number];

/** Leads still being worked (shown in pipelines and follow-up lists). */
export const OPEN_LEAD_STATUSES: readonly LeadStatus[] = [
  'NEW',
  'CONTACTED',
  'QUALIFIED',
  'SITE_VISIT_SCHEDULED',
  'SITE_VISIT_DONE',
  'NEGOTIATION',
];

export const LEAD_ACTIVITY_TYPES = [
  'NOTE',
  'CALL',
  'EMAIL',
  'WHATSAPP',
  'MEETING',
  'STATUS_CHANGE',
  'ASSIGNMENT',
  'FOLLOW_UP',
  'SITE_VISIT',
  'CONVERSION',
] as const;
export type LeadActivityType = (typeof LEAD_ACTIVITY_TYPES)[number];

/** Activity types people log by hand; the rest are written by the system. */
export const MANUAL_ACTIVITY_TYPES = [
  'NOTE',
  'CALL',
  'EMAIL',
  'WHATSAPP',
  'MEETING',
] as const satisfies readonly LeadActivityType[];
export type ManualActivityType = (typeof MANUAL_ACTIVITY_TYPES)[number];
/** Logging one of these on a NEW lead moves it to CONTACTED. */
export const CONTACT_ACTIVITY_TYPES: readonly LeadActivityType[] = [
  'CALL',
  'EMAIL',
  'WHATSAPP',
  'MEETING',
];
/** Authors may delete their own manual timeline entries for this long. */
export const ACTIVITY_DELETE_WINDOW_HOURS = 24;

export const FOLLOW_UP_STATUSES = ['PENDING', 'DONE', 'CANCELLED'] as const;
export type FollowUpStatus = (typeof FOLLOW_UP_STATUSES)[number];

export const SITE_VISIT_STATUSES = ['SCHEDULED', 'COMPLETED', 'CANCELLED', 'NO_SHOW'] as const;
export type SiteVisitStatus = (typeof SITE_VISIT_STATUSES)[number];

/** Default sources every new organization starts with (also back-filled by migration). */
export const DEFAULT_LEAD_SOURCES = [
  'Walk-in',
  'Website',
  'Phone enquiry',
  'Referral',
  'Channel partner',
  'Property portal',
  'Social media',
  'Newspaper / hoarding',
  'Other',
] as const;

export const CRM_LABELS = {
  leadStatus: {
    NEW: 'New',
    CONTACTED: 'Contacted',
    QUALIFIED: 'Qualified',
    SITE_VISIT_SCHEDULED: 'Site visit scheduled',
    SITE_VISIT_DONE: 'Site visit done',
    NEGOTIATION: 'Negotiation',
    WON: 'Won',
    LOST: 'Lost',
  } satisfies Record<LeadStatus, string>,
  activityType: {
    NOTE: 'Note',
    CALL: 'Call',
    EMAIL: 'Email',
    WHATSAPP: 'WhatsApp',
    MEETING: 'Meeting',
    STATUS_CHANGE: 'Status changed',
    ASSIGNMENT: 'Assignment',
    FOLLOW_UP: 'Follow-up',
    SITE_VISIT: 'Site visit',
    CONVERSION: 'Converted to customer',
  } satisfies Record<LeadActivityType, string>,
  followUpStatus: {
    PENDING: 'Pending',
    DONE: 'Done',
    CANCELLED: 'Cancelled',
  } satisfies Record<FollowUpStatus, string>,
  siteVisitStatus: {
    SCHEDULED: 'Scheduled',
    COMPLETED: 'Completed',
    CANCELLED: 'Cancelled',
    NO_SHOW: 'No show',
  } satisfies Record<SiteVisitStatus, string>,
} as const;

// ─── Schemas ─────────────────────────────────────────────────────────────────────

const version = yup.number().integer().min(1).required();

/** ISO 8601 timestamp with time zone (e.g. 2026-12-26T10:30:00.000Z or +05:30). */
export const isoDateTime = () =>
  yup
    .string()
    .trim()
    .matches(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/, {
      message: 'Enter a date and time',
      excludeEmptyString: true,
    })
    .test('real', 'Enter a real date and time', (v) => !v || isRealDateTime(v));

/**
 * Date.parse silently rolls impossible values over ("2027-02-30" → 2 March), so the
 * calendar date and the clock time are checked separately.
 */
function isRealDateTime(v: string): boolean {
  if (Number.isNaN(Date.parse(v)) || !isRealDate(v.slice(0, 10))) return false;
  const hours = Number(v.slice(11, 13));
  const minutes = Number(v.slice(14, 16));
  const seconds = v[16] === ':' ? Number(v.slice(17, 19)) : 0;
  return hours < 24 && minutes < 60 && seconds < 60;
}

const optionalUuid = () =>
  uuidString()
    .transform((v: string) => (v === '' ? null : v))
    .nullable()
    .default(null);

const leadFields = {
  fullName: yup
    .string()
    .trim()
    .min(2, 'Use at least 2 characters')
    .max(150)
    .required('Name is required'),
  phone: phoneString(),
  email: optionalEmailString(),
  city: optionalText(100),
  sourceId: optionalUuid(),
  projectId: optionalUuid(),
  preferredUnitType: yup
    .string()
    .transform((v: string) => (v === '' ? null : v))
    .oneOf(UNIT_TYPES)
    .nullable()
    .default(null),
  preferredConfiguration: optionalText(30),
  budgetMin: moneyString()
    .transform((v: string) => (v === '' ? null : v))
    .nullable()
    .default(null),
  budgetMax: moneyString()
    .transform((v: string) => (v === '' ? null : v))
    .nullable()
    .default(null)
    .test('min-max', 'Maximum budget must be at least the minimum', function check(max) {
      const min = (this.parent as { budgetMin?: string | null }).budgetMin;
      return max == null || min == null || Number(max) >= Number(min);
    }),
  notes: optionalText(2000),
};

export const leadInputSchema = yup.object({
  ...leadFields,
  /** Needs crm.lead.assign; without it the lead is assigned to its creator. */
  assignedMemberId: optionalUuid(),
});
export type LeadInput = yup.InferType<typeof leadInputSchema>;

/** Status and assignment have their own endpoints (they are audited separately). */
export const leadUpdateSchema = yup.object({ ...leadFields, version });
export type LeadUpdateInput = yup.InferType<typeof leadUpdateSchema>;

export const leadStatusSchema = yup.object({
  status: yup.string().oneOf(MANUAL_LEAD_STATUSES).required('Choose a status'),
  lostReason: yup
    .string()
    .trim()
    .max(300)
    .when('status', {
      is: 'LOST',
      then: (s) => s.required('Say why the lead was lost'),
      otherwise: (s) => s.strip(),
    }),
  version,
});
export type LeadStatusInput = yup.InferType<typeof leadStatusSchema>;

export const leadAssignSchema = yup.object({
  /** null = unassign. */
  memberId: uuidString().nullable().defined(),
  version,
});
export type LeadAssignInput = yup.InferType<typeof leadAssignSchema>;

export const LEAD_FOLLOW_UP_FILTERS = ['overdue', 'today', 'upcoming', 'none'] as const;
export type LeadFollowUpFilter = (typeof LEAD_FOLLOW_UP_FILTERS)[number];

export const leadListQuerySchema = yup.object({
  /** Name, phone or email. */
  q: yup.string().trim().max(100).optional(),
  status: csv(LEAD_STATUSES),
  projectId: uuidString().optional(),
  sourceId: uuidString().optional(),
  /** A member id, "me" or "unassigned". */
  assignee: yup
    .string()
    .trim()
    .test(
      'assignee',
      'Must be a member id, "me" or "unassigned"',
      (v) => !v || v === 'me' || v === 'unassigned' || uuidString().isValidSync(v),
    )
    .optional(),
  followUp: yup.string().oneOf(LEAD_FOLLOW_UP_FILTERS).optional(),
  pageSize: yup.number().integer().min(1).max(100).default(25),
  cursor: uuidString().optional(),
});
export type LeadListQuery = yup.InferType<typeof leadListQuerySchema>;

export const leadActivityInputSchema = yup.object({
  type: yup.string().oneOf(MANUAL_ACTIVITY_TYPES).required('Choose a type'),
  body: yup.string().trim().min(1).max(2000).required('Write what happened'),
  /** When it happened; defaults to now. Cannot be in the future. */
  occurredAt: isoDateTime()
    .optional()
    .test(
      'not-future',
      'Cannot be in the future',
      (v) => !v || Date.parse(v) <= Date.now() + 5 * 60 * 1000,
    ),
});
export type LeadActivityInput = yup.InferType<typeof leadActivityInputSchema>;

export const followUpInputSchema = yup.object({
  dueAt: isoDateTime().required('Choose when to follow up'),
  note: optionalText(500),
  /** Defaults to the lead's assignee (or yourself). Another member needs crm.lead.assign. */
  assignedMemberId: optionalUuid(),
});
export type FollowUpInput = yup.InferType<typeof followUpInputSchema>;

export const followUpCompleteSchema = yup.object({
  status: yup
    .string()
    .oneOf(['DONE', 'CANCELLED'] as const)
    .required(),
  outcome: optionalText(500),
});
export type FollowUpCompleteInput = yup.InferType<typeof followUpCompleteSchema>;

export const followUpListQuerySchema = yup.object({
  /** "mine" (assigned to me) or "all" (every follow-up on leads I can see). */
  scope: yup
    .string()
    .oneOf(['mine', 'all'] as const)
    .default('mine'),
  status: yup.string().oneOf(FOLLOW_UP_STATUSES).default('PENDING'),
  due: yup
    .string()
    .oneOf(['overdue', 'today', 'upcoming'] as const)
    .optional(),
  pageSize: yup.number().integer().min(1).max(100).default(25),
  /** Opaque: pass back `meta.nextCursor` (the list is ordered by due date). */
  cursor: yup.string().trim().max(200).optional(),
});
export type FollowUpListQuery = yup.InferType<typeof followUpListQuerySchema>;

export const siteVisitInputSchema = yup.object({
  projectId: uuidString().required('Choose a project'),
  scheduledAt: isoDateTime().required('Choose a date and time'),
  conductedByMemberId: optionalUuid(),
});
export type SiteVisitInput = yup.InferType<typeof siteVisitInputSchema>;

export const siteVisitUpdateSchema = yup.object({
  status: yup.string().oneOf(SITE_VISIT_STATUSES).required(),
  scheduledAt: isoDateTime().optional(),
  feedback: optionalText(1000),
  version,
});
export type SiteVisitUpdateInput = yup.InferType<typeof siteVisitUpdateSchema>;

export const siteVisitListQuerySchema = yup.object({
  projectId: uuidString().optional(),
  status: csv(SITE_VISIT_STATUSES),
  /** Only visits from the start of today (organization time zone) on. */
  upcoming: yup.boolean().default(false),
  pageSize: yup.number().integer().min(1).max(100).default(25),
  /** Opaque: pass back `meta.nextCursor` (the list is ordered by visit time). */
  cursor: yup.string().trim().max(200).optional(),
});
export type SiteVisitListQuery = yup.InferType<typeof siteVisitListQuerySchema>;

/**
 * Convert a lead into a customer: either create a new customer (fields default to the
 * lead's contact details) or link an existing one.
 */
export const leadConvertSchema = yup.object({
  mode: yup
    .string()
    .oneOf(['new', 'existing'] as const)
    .required(),
  customerId: uuidString().when('mode', {
    is: 'existing',
    then: (s) => s.required('Choose the customer'),
    otherwise: (s) => s.strip(),
  }),
  customer: customerInputSchema.default(undefined).when('mode', {
    is: 'new',
    then: (s) => s.required(),
    otherwise: (s) => s.strip(),
  }),
  version,
});
export type LeadConvertInput = yup.InferType<typeof leadConvertSchema>;

export const duplicateQuerySchema = yup
  .object({
    phone: yup.string().trim().max(20).optional(),
    email: yup.string().trim().max(254).optional(),
    /** Leave the record being edited out of the results. */
    excludeLeadId: uuidString().optional(),
    excludeCustomerId: uuidString().optional(),
  })
  .test('one', 'Give a phone number or an email', (v) => Boolean(v.phone || v.email));
export type DuplicateQuery = yup.InferType<typeof duplicateQuerySchema>;

export const leadSourceInputSchema = yup.object({
  name: yup.string().trim().min(2).max(60).required('Name is required'),
  isActive: yup.boolean().default(true),
  sortOrder: yup.number().integer().min(0).max(1000).default(0),
});
export type LeadSourceInput = yup.InferType<typeof leadSourceInputSchema>;

// ─── DTOs ────────────────────────────────────────────────────────────────────────

export interface LeadSourceDto {
  id: string;
  name: string;
  isActive: boolean;
  sortOrder: number;
}

export interface LeadDto {
  id: string;
  fullName: string;
  phone: string;
  email: string | null;
  city: string | null;
  source: { id: string; name: string } | null;
  project: { id: string; code: string; name: string } | null;
  preferredUnitType: UnitType | null;
  preferredConfiguration: string | null;
  budgetMin: string | null;
  budgetMax: string | null;
  notes: string | null;
  status: LeadStatus;
  lostReason: string | null;
  assignedTo: MemberRefDto | null;
  createdBy: MemberRefDto;
  customer: { id: string; customerCode: string; fullName: string } | null;
  convertedAt: string | null;
  nextFollowUpAt: string | null;
  lastActivityAt: string | null;
  statusChangedAt: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface LeadActivityDto {
  id: string;
  leadId: string;
  type: LeadActivityType;
  body: string;
  occurredAt: string;
  createdBy: MemberRefDto;
  /** True when you may delete it (your own manual entry, within the window). */
  canDelete: boolean;
  createdAt: string;
}

export interface FollowUpDto {
  id: string;
  /** projectId: the lead's project (null = none), for gating actions on this row. */
  lead: {
    id: string;
    fullName: string;
    phone: string;
    status: LeadStatus;
    projectId: string | null;
  };
  dueAt: string;
  note: string | null;
  status: FollowUpStatus;
  outcome: string | null;
  assignedTo: MemberRefDto;
  createdBy: MemberRefDto;
  completedBy: MemberRefDto | null;
  completedAt: string | null;
  createdAt: string;
}

export interface SiteVisitDto {
  id: string;
  lead: { id: string; fullName: string; phone: string; projectId: string | null };
  project: { id: string; code: string; name: string };
  scheduledAt: string;
  status: SiteVisitStatus;
  conductedBy: MemberRefDto | null;
  feedback: string | null;
  completedAt: string | null;
  createdBy: MemberRefDto;
  version: number;
  createdAt: string;
}

/** Pipeline numbers for the CRM screen (only leads you can see). */
export interface LeadSummaryDto {
  byStatus: Record<LeadStatus, number>;
  /** Open leads with nobody assigned. */
  unassigned: number;
  overdueFollowUps: number;
  todayFollowUps: number;
  upcomingSiteVisits: number;
}

export interface DuplicateLeadMatchDto {
  id: string;
  fullName: string;
  status: LeadStatus;
  assignedTo: MemberRefDto | null;
  matchedOn: ('phone' | 'email')[];
}

export interface DuplicateCustomerMatchDto {
  id: string;
  customerCode: string;
  fullName: string;
  matchedOn: ('phone' | 'email')[];
}

export interface DuplicateMatchesDto {
  /** Matching leads you may open. */
  leads: DuplicateLeadMatchDto[];
  /**
   * How many more matching leads exist that you may NOT open. Only the number is given
   * (no name, status or owner), so the check cannot be used to look leads up.
   */
  hiddenLeadCount: number;
  /** Empty unless you hold customer.view. */
  customers: DuplicateCustomerMatchDto[];
}
