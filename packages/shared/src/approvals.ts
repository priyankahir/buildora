import * as yup from 'yup';
import type { MemberRefDto } from './customers.js';
import type { PermissionKey } from './permissions.js';
import { moneyString, uuidString } from './validation.js';

/**
 * Approvals engine (Phase 7.3). A document that needs approval opens an approval
 * request; the request copies its steps from the matching rule when it opens (later rule
 * changes never affect it). Each step is approved by one person holding the step's role
 * (or, without a rule, the document type's approval permission). Nobody approves their
 * own request, and one person approves at most one step of a request. The last approval
 * completes the document; a rejection at any step rejects it.
 *
 * Rules: per document type, an amount from which the rule applies and optionally one
 * project. For a request the most specific rule wins: a rule for its project before a
 * rule for all projects, then the highest amount not above the request's amount.
 */

export const APPROVAL_ENTITY_TYPES = [
  'STOCK_ADJUSTMENT',
  'PURCHASE_REQUEST',
  'PURCHASE_ORDER',
  'VENDOR_BILL',
  'VENDOR_PAYMENT',
  'EXPENSE_CLAIM',
] as const;
export type ApprovalEntityType = (typeof APPROVAL_ENTITY_TYPES)[number];

/** Who approves when no rule matches: one person with this permission. */
export const APPROVAL_DEFAULT_PERMISSION: Record<ApprovalEntityType, PermissionKey> = {
  STOCK_ADJUSTMENT: 'inventory.adjust.approve',
  PURCHASE_REQUEST: 'procurement.request.approve',
  PURCHASE_ORDER: 'procurement.po.approve',
  VENDOR_BILL: 'finance.bill.approve',
  VENDOR_PAYMENT: 'finance.vendor_payment.approve',
  EXPENSE_CLAIM: 'finance.expense.approve',
};

export const APPROVAL_REQUEST_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] as const;
export type ApprovalRequestStatus = (typeof APPROVAL_REQUEST_STATUSES)[number];

/** WAITING: a later step; PENDING: the step being decided now. */
export const APPROVAL_STEP_STATUSES = [
  'WAITING',
  'PENDING',
  'APPROVED',
  'REJECTED',
  'CANCELLED',
] as const;
export type ApprovalStepStatus = (typeof APPROVAL_STEP_STATUSES)[number];

export const APPROVAL_LABELS = {
  entityType: {
    STOCK_ADJUSTMENT: 'Stock adjustment',
    PURCHASE_REQUEST: 'Purchase request',
    PURCHASE_ORDER: 'Purchase order',
    VENDOR_BILL: 'Vendor bill',
    VENDOR_PAYMENT: 'Vendor payment',
    EXPENSE_CLAIM: 'Expense claim',
  } satisfies Record<ApprovalEntityType, string>,
  requestStatus: {
    PENDING: 'Waiting for approval',
    APPROVED: 'Approved',
    REJECTED: 'Rejected',
    CANCELLED: 'Withdrawn',
  } satisfies Record<ApprovalRequestStatus, string>,
  stepStatus: {
    WAITING: 'Not yet',
    PENDING: 'Waiting',
    APPROVED: 'Approved',
    REJECTED: 'Rejected',
    CANCELLED: 'Withdrawn',
  } satisfies Record<ApprovalStepStatus, string>,
} as const;

export const MAX_APPROVAL_STEPS = 5;

// ─── Schemas ────────────────────────────────────────────────────────────────────

const version = yup.number().integer().min(1).required();

export const approvalRuleInputSchema = yup.object({
  name: yup
    .string()
    .trim()
    .min(2, 'Use at least 2 characters')
    .max(100)
    .required('Name is required'),
  entityType: yup
    .string()
    .oneOf(APPROVAL_ENTITY_TYPES, 'Choose a document type')
    .required('Choose a document type'),
  /** The rule applies to documents of at least this value. */
  minAmount: moneyString()
    .transform((v: unknown) => (v === '' || v === null || v === undefined ? '0' : v))
    .default('0'),
  /** Only documents of this project; null = every project. */
  projectId: uuidString()
    .transform((v: unknown) => (v === '' ? null : v))
    .nullable()
    .default(null),
  steps: yup
    .array(yup.object({ roleId: uuidString().required('Choose a role') }).required())
    .min(1, 'Add at least one approval step')
    .max(MAX_APPROVAL_STEPS, `Use at most ${MAX_APPROVAL_STEPS} steps`)
    .required(),
});
export type ApprovalRuleInput = yup.InferType<typeof approvalRuleInputSchema>;

export const approvalRuleUpdateSchema = approvalRuleInputSchema.shape({ version });
export type ApprovalRuleUpdateInput = yup.InferType<typeof approvalRuleUpdateSchema>;

export const approvalRuleListQuerySchema = yup.object({
  entityType: yup.string().oneOf(APPROVAL_ENTITY_TYPES).optional(),
  includeArchived: yup.boolean().default(false),
});
export type ApprovalRuleListQuery = yup.InferType<typeof approvalRuleListQuerySchema>;

export const approvalDecisionSchema = yup.object({
  decision: yup
    .string()
    .oneOf(['APPROVE', 'REJECT'] as const)
    .required(),
  comment: yup
    .string()
    .trim()
    .max(500)
    .when('decision', {
      is: 'REJECT',
      then: (s) => s.required('Give a reason for rejecting'),
      otherwise: (s) => s.optional(),
    }),
  version,
});
export type ApprovalDecisionInput = yup.InferType<typeof approvalDecisionSchema>;

export const APPROVAL_LIST_SCOPES = ['mine', 'requested', 'all'] as const;
export type ApprovalListScope = (typeof APPROVAL_LIST_SCOPES)[number];

export const approvalListQuerySchema = yup.object({
  /** mine: waiting for me now; requested: I asked; all: everything (settings managers). */
  scope: yup.string().oneOf(APPROVAL_LIST_SCOPES).default('mine'),
  status: yup.string().oneOf(APPROVAL_REQUEST_STATUSES).optional(),
  entityType: yup.string().oneOf(APPROVAL_ENTITY_TYPES).optional(),
  pageSize: yup.number().integer().min(1).max(100).default(25),
  cursor: uuidString().optional(),
});
export type ApprovalListQuery = yup.InferType<typeof approvalListQuerySchema>;

// ─── DTOs ───────────────────────────────────────────────────────────────────────

export interface ApprovalRuleDto {
  id: string;
  name: string;
  entityType: ApprovalEntityType;
  minAmount: string;
  project: { id: string; name: string } | null;
  steps: { stepNo: number; role: { id: string; name: string } }[];
  archivedAt: string | null;
  version: number;
  createdAt: string;
}

export interface ApprovalStepDto {
  stepNo: number;
  /** "Finance Manager", or "Anyone who may approve stock adjustments" without a rule. */
  approverLabel: string;
  status: ApprovalStepStatus;
  actedBy: MemberRefDto | null;
  actedAt: string | null;
  comment: string | null;
}

export interface ApprovalRequestDto {
  id: string;
  entityType: ApprovalEntityType;
  entityId: string;
  /** e.g. "ADJ-00004" */
  entityLabel: string;
  /** Value the rule was chosen by (estimated for stock adjustments). */
  amount: string;
  project: { id: string; name: string } | null;
  status: ApprovalRequestStatus;
  /** The rule the steps came from; null = the default (one approver with the permission). */
  ruleName: string | null;
  currentStep: number | null;
  steps: ApprovalStepDto[];
  requestedBy: MemberRefDto;
  createdAt: string;
  decidedAt: string | null;
  /** The calling member may decide the current step now. */
  canAct: boolean;
  version: number;
}
