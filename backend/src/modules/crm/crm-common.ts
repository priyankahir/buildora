import {
  CRM_LABELS,
  ErrorCode,
  OPEN_LEAD_STATUSES,
  type LeadActivityType,
  type LeadDto,
  type LeadStatus,
  type MemberRefDto,
  type PermissionKey,
} from '@buildora/shared';
import type { Prisma } from '../../database/prisma.js';
import type { TenantTx } from '../../database/tenant.js';
import { AppError, NotFoundError } from '../../shared/errors/app-error.js';
import { uuidv7 } from '../../shared/ids.js';
import type { TenantContext } from '../../types/context.js';
import { writeAudit, type AuditFields } from '../audit/audit.writer.js';
import { hasProjectPermission } from '../authz/project-access.js';
import { assertCanViewLead, assertLeadPermissionInProject } from './lead-access.js';

// ─── Errors ──────────────────────────────────────────────────────────────────────

export function invalidState(message: string): AppError {
  return new AppError(ErrorCode.INVALID_STATE, message);
}

export function invalidField(field: string, message: string): AppError {
  return new AppError(ErrorCode.VALIDATION_FAILED, 'Some fields are invalid.', {
    details: [{ field, message }],
  });
}

// ─── Selects & mapping ───────────────────────────────────────────────────────────

/** A member as shown next to records: id + current display name (one batched query). */
export const memberRefSelect = {
  select: { id: true, user: { select: { fullName: true } } },
} as const;

export function toMemberRef(m: { id: string; user: { fullName: string } }): MemberRefDto {
  return { id: m.id, name: m.user.fullName };
}

export const iso = (d: Date | null): string | null => d?.toISOString() ?? null;
export const money = (d: Prisma.Decimal | null): string | null => (d ? d.toFixed(2) : null);

export const leadSelect = {
  id: true,
  fullName: true,
  phone: true,
  email: true,
  city: true,
  sourceId: true,
  projectId: true,
  preferredUnitType: true,
  preferredConfiguration: true,
  budgetMin: true,
  budgetMax: true,
  notes: true,
  status: true,
  lostReason: true,
  assignedMemberId: true,
  createdByMemberId: true,
  customerId: true,
  convertedAt: true,
  nextFollowUpAt: true,
  lastActivityAt: true,
  statusChangedAt: true,
  version: true,
  createdAt: true,
  updatedAt: true,
  source: { select: { id: true, name: true } },
  project: { select: { id: true, code: true, name: true } },
  assignedTo: memberRefSelect,
  createdBy: memberRefSelect,
  customer: { select: { id: true, customerCode: true, fullName: true } },
} satisfies Prisma.LeadSelect;

export type LeadRow = Prisma.LeadGetPayload<{ select: typeof leadSelect }>;

export function toLeadDto(r: LeadRow): LeadDto {
  return {
    id: r.id,
    fullName: r.fullName,
    phone: r.phone,
    email: r.email,
    city: r.city,
    source: r.source,
    project: r.project,
    preferredUnitType: r.preferredUnitType,
    preferredConfiguration: r.preferredConfiguration,
    budgetMin: money(r.budgetMin),
    budgetMax: money(r.budgetMax),
    notes: r.notes,
    status: r.status,
    lostReason: r.lostReason,
    assignedTo: r.assignedTo ? toMemberRef(r.assignedTo) : null,
    createdBy: toMemberRef(r.createdBy),
    customer: r.customer,
    convertedAt: iso(r.convertedAt),
    nextFollowUpAt: iso(r.nextFollowUpAt),
    lastActivityAt: iso(r.lastActivityAt),
    statusChangedAt: r.statusChangedAt.toISOString(),
    version: r.version,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

// ─── Loading leads ───────────────────────────────────────────────────────────────

/**
 * A lead the member may see. Missing, soft-deleted, another organization's (RLS) and
 * invisible leads all get the same 404, so ids reveal nothing.
 */
export async function loadVisibleLead(
  tx: TenantTx,
  ctx: TenantContext,
  leadId: string,
): Promise<LeadRow> {
  const lead = await tx.lead.findFirst({
    where: { id: leadId, organizationId: ctx.organizationId, deletedAt: null },
    select: leadSelect,
  });
  assertCanViewLead(ctx, lead);
  return lead;
}

/**
 * Load a lead for a change, holding its row lock until the transaction ends. Every
 * change to a lead, its timeline, follow-ups or site visits takes this lock first, so
 * state checks and the derived fields (status, next follow-up, last activity) are
 * computed from a consistent picture even when two people work on one lead at once.
 */
export async function lockLead(tx: TenantTx, ctx: TenantContext, leadId: string): Promise<LeadRow> {
  await tx.$queryRaw`SELECT id FROM leads
                     WHERE id = ${leadId}::uuid AND organization_id = ${ctx.organizationId}::uuid
                     FOR UPDATE`;
  return loadVisibleLead(tx, ctx, leadId);
}

/**
 * lockLead for a record that belongs to a lead (follow-up, site visit): when the lead is
 * invisible or deleted, the record itself is "not found".
 */
export async function lockLeadOf(
  tx: TenantTx,
  ctx: TenantContext,
  leadId: string,
  notFoundMessage: string,
): Promise<LeadRow> {
  try {
    return await lockLead(tx, ctx, leadId);
  } catch (err) {
    if (err instanceof NotFoundError) throw new NotFoundError(notFoundMessage);
    throw err;
  }
}

export async function readLeadDto(tx: TenantTx, leadId: string): Promise<LeadDto> {
  return toLeadDto(await tx.lead.findFirstOrThrow({ where: { id: leadId }, select: leadSelect }));
}

// ─── State rules ─────────────────────────────────────────────────────────────────

/** WON is set by a confirmed booking (Phase 6.3); from then on the lead is read-only. */
export function assertNotWon(lead: { status: LeadStatus }): void {
  if (lead.status === 'WON') {
    throw invalidState('This lead is won (booked) and can no longer be changed.');
  }
}

/** Follow-ups and site visits are only planned for leads still being worked. */
export function assertOpen(lead: { status: LeadStatus }): void {
  assertNotWon(lead);
  if (!OPEN_LEAD_STATUSES.includes(lead.status)) {
    throw invalidState('This lead is marked as lost. Reopen it (change its status) first.');
  }
}

// ─── Projects & sources ──────────────────────────────────────────────────────────

/**
 * A project a lead or site visit is being put into (never trusted from the request):
 * it must exist in this organization and be visible to the member (otherwise 404, as
 * for any unknown id), the member must hold `key` there (403), and it must not be
 * archived (INVALID_STATE).
 */
export async function loadTargetProject(
  tx: TenantTx,
  ctx: TenantContext,
  projectId: string,
  key: PermissionKey,
) {
  const project = await tx.project.findFirst({
    where: { id: projectId, organizationId: ctx.organizationId },
    select: { id: true, code: true, name: true, archivedAt: true },
  });
  const visibleWith: PermissionKey[] = ['project.view', 'property.view', key];
  if (!project || !visibleWith.some((k) => hasProjectPermission(ctx, project.id, k))) {
    throw new NotFoundError('Project not found.');
  }
  assertLeadPermissionInProject(ctx, project.id, key);
  if (project.archivedAt) {
    throw invalidState('This project is archived. Choose an active project.');
  }
  return project;
}

/** Leads may only be given an ACTIVE source of this organization. */
export async function assertActiveSource(tx: TenantTx, ctx: TenantContext, sourceId: string) {
  const source = await tx.leadSource.findFirst({
    where: { id: sourceId, organizationId: ctx.organizationId },
    select: { id: true, name: true, isActive: true },
  });
  if (!source?.isActive) throw invalidField('sourceId', 'Choose an active lead source');
  return source;
}

// ─── Timeline & derived fields ───────────────────────────────────────────────────

let lastTimelineIdTime = 0;

/**
 * UUIDv7 ids that strictly increase within this process, so the entries one action
 * writes in the same millisecond (e.g. "Call" then "New → Contacted") keep their order
 * in the timeline (sorted by occurredAt, then id).
 */
export function timelineId(): string {
  const now = Date.now();
  lastTimelineIdTime = now > lastTimelineIdTime ? now : lastTimelineIdTime + 1;
  return uuidv7(lastTimelineIdTime);
}

export interface TimelineEntry {
  type: LeadActivityType;
  body: string;
  /** Defaults to now. */
  occurredAt?: Date;
}

/**
 * Move `lastActivityAt` forward to `at` (never backwards). Invariant: a lead's
 * lastActivityAt is the time of its newest timeline entry.
 */
export async function bumpLastActivity(
  tx: TenantTx,
  ctx: TenantContext,
  leadId: string,
  at: Date,
): Promise<void> {
  await tx.lead.updateMany({
    where: {
      id: leadId,
      organizationId: ctx.organizationId,
      OR: [{ lastActivityAt: null }, { lastActivityAt: { lt: at } }],
    },
    data: { lastActivityAt: at },
  });
}

/** Insert timeline entries (written by the system on behalf of the member). */
export async function appendTimeline(
  tx: TenantTx,
  ctx: TenantContext,
  leadId: string,
  entries: TimelineEntry[],
): Promise<void> {
  if (entries.length === 0) return;
  const now = new Date();
  const rows = entries.map((e) => ({
    id: timelineId(),
    organizationId: ctx.organizationId,
    leadId,
    type: e.type,
    body: e.body.slice(0, 2000),
    occurredAt: e.occurredAt ?? now,
    createdByMemberId: ctx.memberId,
  }));
  await tx.leadActivity.createMany({ data: rows });
  const latest = new Date(Math.max(...rows.map((r) => r.occurredAt.getTime())));
  await bumpLastActivity(tx, ctx, leadId, latest);
}

/** Recompute lastActivityAt from the remaining entries (after a deletion). */
export async function refreshLastActivity(
  tx: TenantTx,
  ctx: TenantContext,
  leadId: string,
): Promise<void> {
  const agg = await tx.leadActivity.aggregate({
    where: { organizationId: ctx.organizationId, leadId },
    _max: { occurredAt: true },
  });
  await tx.lead.updateMany({
    where: { id: leadId, organizationId: ctx.organizationId },
    data: { lastActivityAt: agg._max.occurredAt },
  });
}

/** nextFollowUpAt = earliest PENDING follow-up of the lead (null when there is none). */
export async function refreshNextFollowUp(
  tx: TenantTx,
  ctx: TenantContext,
  leadId: string,
): Promise<void> {
  const agg = await tx.followUp.aggregate({
    where: { organizationId: ctx.organizationId, leadId, status: 'PENDING' },
    _min: { dueAt: true },
  });
  await tx.lead.updateMany({
    where: { id: leadId, organizationId: ctx.organizationId },
    data: { nextFollowUpAt: agg._min.dueAt },
  });
}

/**
 * A lead stops being worked (marked LOST or deleted): cancel its PENDING follow-ups and
 * SCHEDULED site visits so nobody is reminded about it and the overdue counts stay true,
 * and clear `nextFollowUpAt`. The caller holds the lead's row lock and writes the audit.
 */
export async function closeOutLead(
  tx: TenantTx,
  ctx: TenantContext,
  leadId: string,
  reason: string,
): Promise<{ cancelledFollowUps: number; cancelledSiteVisits: number }> {
  const now = new Date();
  const followUps = await tx.followUp.updateMany({
    where: { organizationId: ctx.organizationId, leadId, status: 'PENDING' },
    data: {
      status: 'CANCELLED',
      outcome: reason,
      completedAt: now,
      completedByMemberId: ctx.memberId,
    },
  });
  const visits = await tx.siteVisit.updateMany({
    where: { organizationId: ctx.organizationId, leadId, status: 'SCHEDULED' },
    data: { status: 'CANCELLED', version: { increment: 1 } },
  });
  await tx.lead.updateMany({
    where: { id: leadId, organizationId: ctx.organizationId },
    data: { nextFollowUpAt: null },
  });
  return { cancelledFollowUps: followUps.count, cancelledSiteVisits: visits.count };
}

export function statusChangeText(
  from: LeadStatus,
  to: LeadStatus,
  lostReason?: string | null,
): string {
  const text = `${CRM_LABELS.leadStatus[from]} → ${CRM_LABELS.leadStatus[to]}`;
  return to === 'LOST' && lostReason ? `${text} · Reason: ${lostReason}` : text;
}

/**
 * Move a lead to another status as a CONSEQUENCE of something else (first contact
 * logged, site visit scheduled or completed): row, timeline entry and audit record,
 * like a manual change. The caller holds the lead's row lock.
 */
export async function autoMoveStatus(
  tx: TenantTx,
  ctx: TenantContext,
  lead: Pick<LeadRow, 'id' | 'fullName' | 'status'>,
  to: LeadStatus,
  trigger: string,
): Promise<void> {
  await tx.lead.update({
    where: { id: lead.id },
    data: { status: to, lostReason: null, statusChangedAt: new Date(), version: { increment: 1 } },
    select: { id: true },
  });
  await appendTimeline(tx, ctx, lead.id, [
    { type: 'STATUS_CHANGE', body: statusChangeText(lead.status, to) },
  ]);
  await writeAudit(tx, ctx, {
    action: 'lead.status_changed',
    entityType: 'lead',
    entityId: lead.id,
    entityLabel: lead.fullName,
    before: { status: lead.status },
    after: { status: to, trigger },
  });
}

// ─── Audit ───────────────────────────────────────────────────────────────────────

/**
 * What the audit log keeps about a lead: the name and sales attributes. Contact
 * details and free text are personal data and are never copied into the append-only
 * log (see redactedChanges).
 */
export function leadAuditFields(r: LeadRow): AuditFields {
  return {
    fullName: r.fullName,
    project: r.project?.name ?? null,
    source: r.source?.name ?? null,
    city: r.city,
    preferredUnitType: r.preferredUnitType,
    preferredConfiguration: r.preferredConfiguration,
    budgetMin: money(r.budgetMin),
    budgetMax: money(r.budgetMax),
  };
}

export { redactedChanges } from '../audit/audit.writer.js';
