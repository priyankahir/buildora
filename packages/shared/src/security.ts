import * as yup from 'yup';
import { ALL_PERMISSION_KEYS } from './permissions.js';
import { uuidString } from './validation.js';

// ─── Role editor (Phase 5) ───────────────────────────────────────────────────────

/**
 * Create a custom role, or replace a role's definition (PUT). For system roles only
 * the permission list may change; the Owner role cannot be edited at all.
 */
export const roleInputSchema = yup.object({
  name: yup
    .string()
    .trim()
    .min(2, 'Use at least 2 characters')
    .max(100)
    .required('Name is required'),
  description: yup.string().trim().max(500).nullable().default(null),
  permissions: yup
    .array(
      yup
        .string()
        .oneOf(ALL_PERMISSION_KEYS as readonly string[], 'Unknown permission')
        .required(),
    )
    .max(ALL_PERMISSION_KEYS.length)
    .default([])
    .required(),
});

export type RoleInput = yup.InferType<typeof roleInputSchema>;

// ─── Audit log (Phase 5) ─────────────────────────────────────────────────────────

/** Every audited action. Adding one here is the only way to write it. */
export const AUDIT_ACTIONS = [
  'organization.created',
  'organization.updated',
  'organization.security_updated',
  'member.joined',
  'member.status_changed',
  'member.roles_changed',
  'member.removed',
  'invitation.created',
  'invitation.revoked',
  'role.created',
  'role.updated',
  'role.deleted',
  'member.project_roles_changed',
  'member.impersonation_started',
  'member.impersonation_ended',
  'project.created',
  'project.updated',
  'project.archived',
  'building.created',
  'building.updated',
  'building.deleted',
  'unit.created',
  'units.bulk_created',
  'unit.updated',
  'unit.pricing_changed',
  'unit.status_changed',
  'unit.deleted',
  'lead_source.created',
  'lead_source.updated',
  'lead.created',
  'lead.updated',
  'lead.status_changed',
  'lead.assigned',
  'lead.deleted',
  'lead.converted',
  'lead_activity.deleted',
  'site_visit.scheduled',
  'site_visit.updated',
  'customer.created',
  'customer.updated',
  'customer.archived',
  'customer.kyc_updated',
  'customer.kyc_verified',
  'customer.kyc_revealed',
  'payment_plan.created',
  'payment_plan.updated',
  'booking.held',
  'booking.released',
  'booking.expired',
  'booking.confirmation_requested',
  'booking.confirmed',
  'booking.approved',
  'booking.rejected',
  'booking.agreement_signed',
  'booking.registered',
  'booking.cancelled',
  'booking.transferred',
  'account.created',
  'account.updated',
  'fiscal_year.closed',
  'journal.created',
  'journal.updated',
  'journal.posted',
  'journal.reversed',
  'invoice.created',
  'invoice.issued',
  'invoice.cancelled',
  'payment.recorded',
  'payment.cleared',
  'payment.bounced',
  'payment.reversed',
  'document.uploaded',
  'document.rejected',
  'document.deleted',
  'organization.profile_updated',
  'organization.sample_created',
  'organization.sample_closed',
  'receipt.printed',
  'receipt.emailed',
  'vendor.created',
  'vendor.updated',
  'vendor.archived',
  'vendor.bank_change_requested',
  'vendor.bank_change_approved',
  'vendor.bank_change_rejected',
  'vendor.bank_change_withdrawn',
  'vendor.bank_revealed',
  'inventory_item.created',
  'inventory_item.updated',
  'inventory_item.archived',
  'warehouse.created',
  'warehouse.updated',
  'warehouse.archived',
  'stock.issued',
  'stock.returned',
  'stock.transferred',
  'stock.adjustment_requested',
  'stock.adjustment_approved',
  'stock.adjustment_rejected',
  'stock.adjustment_withdrawn',
  'approval_rule.created',
  'approval_rule.updated',
  'approval_rule.archived',
  'approval.requested',
  'approval.step_approved',
  'approval.approved',
  'approval.rejected',
  'approval.cancelled',
  'purchase_request.created',
  'purchase_request.approved',
  'purchase_request.rejected',
  'purchase_request.withdrawn',
  'purchase_request.closed',
  'quotation.recorded',
  'quotation.cancelled',
  'purchase_order.created',
  'purchase_order.approved',
  'purchase_order.rejected',
  'purchase_order.withdrawn',
  'purchase_order.issued',
  'purchase_order.cancelled',
  'purchase_order.closed',
  'goods.received',
  'vendor_bill.created',
  'vendor_bill.posted',
  'vendor_bill.rejected',
  'vendor_bill.withdrawn',
  'vendor_bill.cancelled',
  'vendor_payment.created',
  'vendor_payment.approved',
  'vendor_payment.rejected',
  'vendor_payment.withdrawn',
  'vendor_payment.cancelled',
  'vendor_payment.paid',
  'vendor_payment.reversed',
  'expense_claim.submitted',
  'expense_claim.approved',
  'expense_claim.rejected',
  'expense_claim.withdrawn',
  'expense_claim.reimbursed',
] as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export const AUDIT_ENTITY_TYPES = [
  'organization',
  'member',
  'invitation',
  'role',
  'project',
  'building',
  'unit',
  'lead_source',
  'lead',
  'site_visit',
  'customer',
  'payment_plan',
  'booking',
  'account',
  'fiscal_year',
  'journal_entry',
  'invoice',
  'payment',
  'vendor',
  'inventory_item',
  'warehouse',
  'stock_document',
  'approval_rule',
  'approval_request',
  'purchase_request',
  'quotation',
  'purchase_order',
  'vendor_bill',
  'vendor_payment',
  'expense_claim',
] as const;
export type AuditEntityType = (typeof AUDIT_ENTITY_TYPES)[number];

/** Human-readable labels for the audit log screen. */
export const AUDIT_ACTION_LABELS: Record<AuditAction, string> = {
  'organization.created': 'Organization created',
  'organization.updated': 'Organization profile updated',
  'organization.security_updated': 'Security settings changed',
  'member.joined': 'Member joined',
  'member.status_changed': 'Member status changed',
  'member.roles_changed': 'Member roles changed',
  'member.removed': 'Member removed',
  'invitation.created': 'Invitation sent',
  'invitation.revoked': 'Invitation revoked',
  'role.created': 'Role created',
  'role.updated': 'Role updated',
  'role.deleted': 'Role deleted',
  'member.project_roles_changed': 'Project access changed',
  'member.impersonation_started': 'Owner started viewing as member',
  'member.impersonation_ended': 'Owner stopped viewing as member',
  'project.created': 'Project created',
  'project.updated': 'Project updated',
  'project.archived': 'Project archived',
  'building.created': 'Building added',
  'building.updated': 'Building updated',
  'building.deleted': 'Building deleted',
  'unit.created': 'Unit added',
  'units.bulk_created': 'Units added in bulk',
  'unit.updated': 'Unit details updated',
  'unit.pricing_changed': 'Unit price changed',
  'unit.status_changed': 'Unit availability changed',
  'unit.deleted': 'Unit deleted',
  'lead_source.created': 'Lead source added',
  'lead_source.updated': 'Lead source updated',
  'lead.created': 'Lead created',
  'lead.updated': 'Lead details updated',
  'lead.status_changed': 'Lead status changed',
  'lead.assigned': 'Lead assigned',
  'lead.deleted': 'Lead deleted',
  'lead.converted': 'Lead converted to customer',
  'lead_activity.deleted': 'Lead timeline entry deleted',
  'site_visit.scheduled': 'Site visit scheduled',
  'site_visit.updated': 'Site visit updated',
  'customer.created': 'Customer created',
  'customer.updated': 'Customer details updated',
  'customer.archived': 'Customer archived',
  'customer.kyc_updated': 'Customer KYC details changed',
  'customer.kyc_verified': 'Customer KYC verified or rejected',
  'customer.kyc_revealed': 'Full KYC number viewed',
  'payment_plan.created': 'Payment plan created',
  'payment_plan.updated': 'Payment plan updated',
  'booking.held': 'Unit put on hold',
  'booking.released': 'Hold released',
  'booking.expired': 'Hold expired',
  'booking.confirmation_requested': 'Booking sent for approval',
  'booking.confirmed': 'Booking confirmed',
  'booking.approved': 'Booking approved',
  'booking.rejected': 'Booking rejected',
  'booking.agreement_signed': 'Sale agreement signed',
  'booking.registered': 'Sale deed registered',
  'booking.cancelled': 'Booking cancelled',
  'booking.transferred': 'Booking transferred to a new owner',
  'account.created': 'Account added',
  'account.updated': 'Account changed',
  'fiscal_year.closed': 'Fiscal year closed',
  'journal.created': 'Journal draft created',
  'journal.updated': 'Journal draft changed',
  'journal.posted': 'Journal entry posted',
  'journal.reversed': 'Journal entry reversed',
  'invoice.created': 'Demand drafted',
  'invoice.issued': 'Demand issued',
  'invoice.cancelled': 'Demand cancelled',
  'payment.recorded': 'Payment recorded',
  'payment.cleared': 'Payment cleared',
  'payment.bounced': 'Payment bounced',
  'payment.reversed': 'Payment reversed',
  'document.uploaded': 'File uploaded',
  'document.rejected': 'File rejected',
  'document.deleted': 'File deleted',
  'organization.profile_updated': 'Letterhead details updated',
  'organization.sample_created': 'Sample data created',
  'organization.sample_closed': 'Sample organization closed',
  'receipt.printed': 'Receipt downloaded',
  'receipt.emailed': 'Receipt emailed',
  'vendor.created': 'Vendor created',
  'vendor.updated': 'Vendor details updated',
  'vendor.archived': 'Vendor archived',
  'vendor.bank_change_requested': 'Vendor bank account change requested',
  'vendor.bank_change_approved': 'Vendor bank account change approved',
  'vendor.bank_change_rejected': 'Vendor bank account change rejected',
  'vendor.bank_change_withdrawn': 'Vendor bank account change withdrawn',
  'vendor.bank_revealed': 'Full vendor account number viewed',
  'inventory_item.created': 'Inventory item created',
  'inventory_item.updated': 'Inventory item updated',
  'inventory_item.archived': 'Inventory item archived',
  'warehouse.created': 'Warehouse created',
  'warehouse.updated': 'Warehouse updated',
  'warehouse.archived': 'Warehouse archived',
  'stock.issued': 'Stock issued to site',
  'stock.returned': 'Stock returned from site',
  'stock.transferred': 'Stock transferred',
  'stock.adjustment_requested': 'Stock adjustment requested',
  'stock.adjustment_approved': 'Stock adjustment approved',
  'stock.adjustment_rejected': 'Stock adjustment rejected',
  'stock.adjustment_withdrawn': 'Stock adjustment withdrawn',
  'approval_rule.created': 'Approval rule created',
  'approval_rule.updated': 'Approval rule updated',
  'approval_rule.archived': 'Approval rule archived',
  'approval.requested': 'Approval requested',
  'approval.step_approved': 'Approval step approved',
  'approval.approved': 'Approved',
  'approval.rejected': 'Rejected',
  'approval.cancelled': 'Approval request withdrawn',
  'purchase_request.created': 'Purchase request raised',
  'purchase_request.approved': 'Purchase request approved',
  'purchase_request.rejected': 'Purchase request rejected',
  'purchase_request.withdrawn': 'Purchase request withdrawn',
  'purchase_request.closed': 'Purchase request closed',
  'quotation.recorded': 'Supplier quotation recorded',
  'quotation.cancelled': 'Supplier quotation cancelled',
  'purchase_order.created': 'Purchase order raised',
  'purchase_order.approved': 'Purchase order approved',
  'purchase_order.rejected': 'Purchase order rejected',
  'purchase_order.withdrawn': 'Purchase order withdrawn',
  'purchase_order.issued': 'Purchase order sent to supplier',
  'purchase_order.cancelled': 'Purchase order cancelled',
  'purchase_order.closed': 'Purchase order closed',
  'goods.received': 'Goods received',
  'vendor_bill.created': 'Vendor bill entered',
  'vendor_bill.posted': 'Vendor bill posted',
  'vendor_bill.rejected': 'Vendor bill rejected',
  'vendor_bill.withdrawn': 'Vendor bill withdrawn',
  'vendor_bill.cancelled': 'Vendor bill cancelled',
  'vendor_payment.created': 'Vendor payment prepared',
  'vendor_payment.approved': 'Vendor payment approved',
  'vendor_payment.rejected': 'Vendor payment rejected',
  'vendor_payment.withdrawn': 'Vendor payment withdrawn',
  'vendor_payment.cancelled': 'Vendor payment cancelled',
  'vendor_payment.paid': 'Vendor payment made',
  'vendor_payment.reversed': 'Vendor payment reversed',
  'expense_claim.submitted': 'Expense claim submitted',
  'expense_claim.approved': 'Expense claim approved',
  'expense_claim.rejected': 'Expense claim rejected',
  'expense_claim.withdrawn': 'Expense claim withdrawn',
  'expense_claim.reimbursed': 'Expense claim reimbursed',
};

export type AuditValue = string | number | boolean | null | string[];

export interface AuditLogDto {
  id: string;
  action: AuditAction;
  entityType: AuditEntityType;
  entityId: string | null;
  /** Readable name of the affected thing at the time (e.g. a member's name). */
  entityLabel: string | null;
  actor: { memberId: string; name: string } | null;
  before: Record<string, AuditValue> | null;
  after: Record<string, AuditValue> | null;
  ip: string | null;
  createdAt: string;
}

export const auditLogQuerySchema = yup.object({
  action: yup
    .string()
    .oneOf(AUDIT_ACTIONS as readonly string[])
    .optional(),
  entityType: yup
    .string()
    .oneOf(AUDIT_ENTITY_TYPES as readonly string[])
    .optional(),
  actorMemberId: uuidString().optional(),
  pageSize: yup.number().integer().min(1).max(100).default(25),
  /** Id of the last row of the previous page (newest first). */
  cursor: uuidString().optional(),
});

export type AuditLogQuery = yup.InferType<typeof auditLogQuerySchema>;

// ─── Two-factor authentication (Phase 5) ─────────────────────────────────────────

export const TOTP_DIGITS = 6;
export const RECOVERY_CODE_COUNT = 10;

const totpCode = yup
  .string()
  .trim()
  .transform((v: string) => v.replace(/\s+/g, ''))
  .matches(/^\d{6}$/, 'Enter the 6-digit code from your authenticator app');

/** Recovery codes look like `k7m2p-9xq4r` (case and dash optional when typed). */
export const RECOVERY_CODE_PATTERN = /^[a-z0-9]{5}-?[a-z0-9]{5}$/;
const recoveryCode = yup
  .string()
  .trim()
  .lowercase()
  .matches(RECOVERY_CODE_PATTERN, 'Enter a recovery code like abcde-12345');

export const mfaConfirmSchema = yup.object({ code: totpCode.required('Code is required') });

/** Sign-in with a recovery code instead of the authenticator app (web form). */
export const mfaRecoveryStepSchema = yup.object({
  recoveryCode: recoveryCode.required('Recovery code is required'),
});

/** Second step of sign-in: either an authenticator code or one recovery code. */
export const mfaVerifySchema = yup
  .object({
    code: totpCode.transform((v: string) => (v === '' ? undefined : v)).optional(),
    recoveryCode: recoveryCode.transform((v: string) => (v === '' ? undefined : v)).optional(),
  })
  .test('one-of', 'Enter a code', (v) => Boolean(v.code) !== Boolean(v.recoveryCode));

export type MfaVerifyInput = yup.InferType<typeof mfaVerifySchema>;

/** Turning MFA off or regenerating recovery codes needs the password AND a current code. */
export const mfaSensitiveActionSchema = yup.object({
  password: yup.string().max(128).required('Password is required'),
  code: totpCode.required('Code is required'),
});

export interface MfaStatusDto {
  enabled: boolean;
  enabledAt: string | null;
  recoveryCodesRemaining: number;
}

/** Shown once while enrolling. The secret is never returned again after confirmation. */
export interface MfaSetupDto {
  secret: string;
  otpauthUri: string;
}

export interface RecoveryCodesDto {
  codes: string[];
}

/** POST /auth/login answers with the user, or asks for the second factor. */
export interface MfaRequiredDto {
  mfaRequired: true;
}

// ─── Organization security settings ──────────────────────────────────────────────

export const updateSecuritySettingsSchema = yup.object({
  requireMfa: yup.boolean().required(),
});

export type UpdateSecuritySettingsInput = yup.InferType<typeof updateSecuritySettingsSchema>;
