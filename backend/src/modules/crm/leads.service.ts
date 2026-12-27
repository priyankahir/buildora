import {
  ErrorCode,
  LEAD_STATUSES,
  OPEN_LEAD_STATUSES,
  normalizeEmail,
  normalizePhone,
  type CursorPageMeta,
  type DuplicateMatchesDto,
  type DuplicateQuery,
  type LeadAssignInput,
  type LeadConvertInput,
  type LeadDto,
  type LeadInput,
  type LeadListQuery,
  type LeadStatus,
  type LeadStatusInput,
  type LeadSummaryDto,
  type LeadUpdateInput,
  type MemberRefDto,
  type PermissionKey,
} from '@buildora/shared';
import { Prisma, type PrismaClient } from '../../database/prisma.js';
import { withTenant } from '../../database/tenant.js';
import { AppError, NotFoundError } from '../../shared/errors/app-error.js';
import { uuidv7 } from '../../shared/ids.js';
import { toCursorPage } from '../../shared/pagination.js';
import type { TenantContext } from '../../types/context.js';
import { diffFields, writeAudit, type AuditFields } from '../audit/audit.writer.js';
import { hasProjectPermission } from '../authz/project-access.js';
import { phoneSearch } from '../customers/customer-search.js';
import { createCustomerRecord } from '../customers/customer-writer.js';
import { findDuplicateCustomers, lockCustomer } from '../customers/customers.repository.js';
import { versionConflict } from '../projects/projects.service.js';
import {
  appendTimeline,
  assertActiveSource,
  assertNotWon,
  closeOutLead,
  invalidField,
  invalidState,
  leadAuditFields,
  leadSelect,
  loadTargetProject,
  loadVisibleLead,
  lockLead,
  memberRefSelect,
  readLeadDto,
  redactedChanges,
  statusChangeText,
  toLeadDto,
  toMemberRef,
  type LeadRow,
} from './crm-common.js';
import { assertCanWorkOnLead, listLeadOwners, memberCanSeeLead } from './crm-members.js';
import { dueRange, loadOrgTimeZone, zonedDayBounds } from './crm-time.js';
import {
  assertLeadPermission,
  assertLeadPermissionInProject,
  canViewLead,
  hasLeadPermission,
  leadVisibilityWhere,
} from './lead-access.js';

/** Most matches returned per kind by the duplicate check. */
const MAX_DUPLICATES = 10;
/** Personal fields: audited as "changed", never with their values. */
const PERSONAL_FIELDS = ['phone', 'email', 'notes'] as const;

const dec = (v: string | null | undefined) => (v ? new Prisma.Decimal(v) : null);

/** Column values from validated input (normalised phone/email included for duplicates). */
function leadData(input: Omit<LeadInput, 'assignedMemberId'>) {
  const phoneNormalized = normalizePhone(input.phone);
  // The Yup schema already rejects numbers normalizePhone cannot read.
  if (!phoneNormalized) throw invalidField('phone', 'Enter a valid phone number');
  const budgetMin = dec(input.budgetMin);
  const budgetMax = dec(input.budgetMax);
  // Exact decimal comparison (the schema's check uses floating point).
  if (budgetMin && budgetMax && budgetMin.greaterThan(budgetMax)) {
    throw invalidField('budgetMax', 'Maximum budget must be at least the minimum');
  }
  return {
    fullName: input.fullName,
    phone: input.phone,
    phoneNormalized,
    email: input.email ?? null,
    emailNormalized: normalizeEmail(input.email),
    city: input.city ?? null,
    sourceId: input.sourceId ?? null,
    projectId: input.projectId ?? null,
    preferredUnitType: input.preferredUnitType ?? null,
    preferredConfiguration: input.preferredConfiguration ?? null,
    budgetMin,
    budgetMax,
    notes: input.notes ?? null,
  };
}

const personal = (r: Pick<LeadRow, 'phone' | 'email' | 'notes'>) => ({
  phone: r.phone,
  email: r.email,
  notes: r.notes,
});

/**
 * Name, email or phone. Only a phone-LIKE query (digits, spaces, + ( ) . -) is matched
 * against the normalised number ("98123" ⊂ "+9198123…"); "Tower 1234" stays text.
 */
function searchConditions(q: string): Prisma.LeadWhereInput[] {
  const or: Prisma.LeadWhereInput[] = [
    { fullName: { contains: q, mode: 'insensitive' } },
    { email: { contains: q, mode: 'insensitive' } },
    { phone: { contains: q } },
  ];
  const phone = phoneSearch(q);
  if (phone) {
    or.push({
      phoneNormalized: phone.kind === 'exact' ? phone.value : { contains: phone.value },
    });
  }
  return or;
}

function assignmentText(previous: string | null, next: string | null): string {
  if (previous === null) return `Assigned to ${next ?? 'nobody'}`;
  if (next === null) return `Unassigned (was ${previous})`;
  return `Reassigned from ${previous} to ${next}`;
}

function forbidden(message: string, field?: string): AppError {
  return new AppError(ErrorCode.FORBIDDEN, message, {
    ...(field ? { details: [{ field, message: 'Not allowed' }] } : {}),
  });
}

export function createLeadsService(prisma: PrismaClient) {
  return {
    /** Newest first; only leads the member may see (own / all, per project). */
    async list(
      ctx: TenantContext,
      query: LeadListQuery,
    ): Promise<{ items: LeadDto[]; meta: CursorPageMeta }> {
      return withTenant(prisma, ctx, async (tx) => {
        const filters: Prisma.LeadWhereInput[] = [leadVisibilityWhere(ctx)];
        if (query.q) filters.push({ OR: searchConditions(query.q) });
        if (query.status?.length) filters.push({ status: { in: query.status } });
        if (query.projectId) filters.push({ projectId: query.projectId });
        if (query.sourceId) filters.push({ sourceId: query.sourceId });
        if (query.assignee) {
          filters.push({
            assignedMemberId:
              query.assignee === 'me'
                ? ctx.memberId
                : query.assignee === 'unassigned'
                  ? null
                  : query.assignee,
          });
        }
        if (query.followUp === 'none') {
          filters.push({ nextFollowUpAt: null });
        } else if (query.followUp) {
          const zone = await loadOrgTimeZone(tx, ctx.organizationId);
          filters.push({
            nextFollowUpAt: dueRange(query.followUp, zonedDayBounds(new Date(), zone)),
          });
        }
        // UUIDv7 ids are time-ordered: keyset on the id alone is exact.
        if (query.cursor) filters.push({ id: { lt: query.cursor } });
        const rows = await tx.lead.findMany({
          where: { organizationId: ctx.organizationId, deletedAt: null, AND: filters },
          select: leadSelect,
          orderBy: { id: 'desc' },
          take: query.pageSize + 1,
        });
        const page = toCursorPage(rows, query);
        return { meta: page.meta, items: page.items.map(toLeadDto) };
      });
    },

    /**
     * Pipeline numbers over the leads the member may see ("today" in the org's zone).
     * `overdueFollowUps` / `todayFollowUps` count LEADS by their next follow-up — the
     * same rule as the list filter `followUp=overdue|today`, so a card and the list it
     * opens always agree.
     */
    async summary(ctx: TenantContext, projectId?: string): Promise<LeadSummaryDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const zone = await loadOrgTimeZone(tx, ctx.organizationId);
        const bounds = zonedDayBounds(new Date(), zone);
        const visible: Prisma.LeadWhereInput = {
          organizationId: ctx.organizationId,
          deletedAt: null,
          AND: [leadVisibilityWhere(ctx), ...(projectId ? [{ projectId }] : [])],
        };
        // Sequential on purpose: one transaction = one connection (no concurrent queries).
        const groups = await tx.lead.groupBy({
          by: ['status'],
          where: visible,
          _count: { _all: true },
        });
        const unassigned = await tx.lead.count({
          where: { ...visible, assignedMemberId: null, status: { in: [...OPEN_LEAD_STATUSES] } },
        });
        const overdue = await tx.lead.count({
          where: { ...visible, nextFollowUpAt: dueRange('overdue', bounds) },
        });
        const today = await tx.lead.count({
          where: { ...visible, nextFollowUpAt: dueRange('today', bounds) },
        });
        const visits = await tx.siteVisit.count({
          where: {
            organizationId: ctx.organizationId,
            status: 'SCHEDULED',
            scheduledAt: { gte: bounds.startOfToday },
            ...(projectId ? { projectId } : {}),
            lead: {
              is: {
                organizationId: ctx.organizationId,
                deletedAt: null,
                AND: [leadVisibilityWhere(ctx)],
              },
            },
          },
        });
        const byStatus = Object.fromEntries(LEAD_STATUSES.map((s) => [s, 0])) as Record<
          LeadStatus,
          number
        >;
        for (const g of groups) byStatus[g.status] = g._count._all;
        return {
          byStatus,
          unassigned,
          overdueFollowUps: overdue,
          todayFollowUps: today,
          upcomingSiteVisits: visits,
        };
      });
    },

    /**
     * Possible duplicates by normalised phone / email (a warning, never a block: family
     * members share phones). Leads the member cannot open are only COUNTED
     * (`hiddenLeadCount`) — no name, status or owner; customers only for members who
     * hold `customer.view`.
     */
    async duplicates(ctx: TenantContext, query: DuplicateQuery): Promise<DuplicateMatchesDto> {
      const phone = normalizePhone(query.phone);
      const email = normalizeEmail(query.email);
      const keys: { phoneNormalized?: string; emailNormalized?: string }[] = [
        ...(phone ? [{ phoneNormalized: phone }] : []),
        ...(email ? [{ emailNormalized: email }] : []),
      ];
      if (keys.length === 0) return { leads: [], hiddenLeadCount: 0, customers: [] };
      const matchedOn = (r: { phoneNormalized: string; emailNormalized: string | null }) => [
        ...(phone && r.phoneNormalized === phone ? (['phone'] as const) : []),
        ...(email && r.emailNormalized === email ? (['email'] as const) : []),
      ];
      return withTenant(prisma, ctx, async (tx) => {
        const leads = await tx.lead.findMany({
          where: {
            organizationId: ctx.organizationId,
            deletedAt: null,
            OR: keys,
            ...(query.excludeLeadId ? { id: { not: query.excludeLeadId } } : {}),
          },
          select: {
            id: true,
            fullName: true,
            status: true,
            projectId: true,
            assignedMemberId: true,
            createdByMemberId: true,
            phoneNormalized: true,
            emailNormalized: true,
            assignedTo: memberRefSelect,
          },
          orderBy: { id: 'desc' },
          take: MAX_DUPLICATES,
        });
        // Customers are organization-level records: only for holders of customer.view.
        const customers = ctx.permissions.has('customer.view')
          ? await findDuplicateCustomers(
              tx,
              ctx.organizationId,
              { phoneNormalized: phone, emailNormalized: email },
              { excludeCustomerId: query.excludeCustomerId, limit: MAX_DUPLICATES },
            )
          : [];
        const visible = leads.filter((l) => canViewLead(ctx, l));
        return {
          leads: visible.map((l) => ({
            id: l.id,
            fullName: l.fullName,
            status: l.status,
            assignedTo: l.assignedTo ? toMemberRef(l.assignedTo) : null,
            matchedOn: matchedOn(l),
          })),
          hiddenLeadCount: leads.length - visible.length,
          customers: customers.map((c) => ({
            id: c.id,
            customerCode: c.customerCode,
            fullName: c.fullName,
            matchedOn: matchedOn(c),
          })),
        };
      });
    },

    async get(ctx: TenantContext, leadId: string): Promise<LeadDto> {
      return withTenant(prisma, ctx, async (tx) =>
        toLeadDto(await loadVisibleLead(tx, ctx, leadId)),
      );
    },

    /**
     * Needs `crm.lead.create` in the lead's project (organization-wide for a lead without
     * one). Assigned to the creator unless someone with `crm.lead.assign` picks another
     * member. Possible duplicates never block (see `duplicates`).
     */
    async create(ctx: TenantContext, input: LeadInput): Promise<LeadDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const projectId = input.projectId ?? null;
        if (projectId) await loadTargetProject(tx, ctx, projectId, 'crm.lead.create');
        else assertLeadPermissionInProject(ctx, null, 'crm.lead.create');
        if (input.sourceId) await assertActiveSource(tx, ctx, input.sourceId);

        const assignedMemberId = input.assignedMemberId ?? ctx.memberId;
        const draft = { projectId, assignedMemberId, createdByMemberId: ctx.memberId };
        if (
          assignedMemberId !== ctx.memberId &&
          !hasLeadPermission(ctx, draft, 'crm.lead.assign')
        ) {
          throw forbidden(
            'Only members who may assign leads can create a lead for someone else.',
            'assignedMemberId',
          );
        }
        if (input.assignedMemberId) {
          await assertCanWorkOnLead(tx, ctx, input.assignedMemberId, draft, 'assignedMemberId');
        }

        const id = uuidv7();
        await tx.lead.create({
          data: {
            id,
            organizationId: ctx.organizationId,
            ...leadData(input),
            assignedMemberId,
            createdByMemberId: ctx.memberId,
          },
          select: { id: true },
        });
        const row = await tx.lead.findFirstOrThrow({ where: { id }, select: leadSelect });
        await writeAudit(tx, ctx, {
          action: 'lead.created',
          entityType: 'lead',
          entityId: id,
          entityLabel: row.fullName,
          after: {
            ...leadAuditFields(row),
            status: row.status,
            assignedTo: row.assignedTo ? toMemberRef(row.assignedTo).name : null,
          },
        });
        return toLeadDto(row);
      });
    },

    /** Details only (status and assignment have their own audited endpoints). */
    async update(ctx: TenantContext, leadId: string, input: LeadUpdateInput): Promise<LeadDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const before = await lockLead(tx, ctx, leadId);
        assertLeadPermission(ctx, before, 'crm.lead.edit');
        assertNotWon(before);
        if (before.version !== input.version) throw versionConflict();

        const projectId = input.projectId ?? null;
        if (projectId !== before.projectId) {
          // Moving needs the permission in the TARGET project too (lead-access.ts).
          if (projectId) await loadTargetProject(tx, ctx, projectId, 'crm.lead.edit');
          else assertLeadPermissionInProject(ctx, null, 'crm.lead.edit');
          const moved = { ...before, projectId };
          if (
            before.assignedMemberId &&
            (await memberCanSeeLead(tx, ctx, before.assignedMemberId, moved)) === false
          ) {
            throw invalidField(
              'projectId',
              'The assigned member has no CRM access to this project. Reassign the lead first.',
            );
          }
        }
        const sourceId = input.sourceId ?? null;
        if (sourceId && sourceId !== before.sourceId) await assertActiveSource(tx, ctx, sourceId);

        const updated = await tx.lead.updateMany({
          where: { id: before.id, organizationId: ctx.organizationId, version: input.version },
          data: { ...leadData(input), version: { increment: 1 } },
        });
        if (updated.count === 0) throw versionConflict();
        const after = await tx.lead.findFirstOrThrow({
          where: { id: before.id },
          select: leadSelect,
        });

        const details = diffFields(leadAuditFields(before), leadAuditFields(after));
        const hidden = redactedChanges(PERSONAL_FIELDS, personal(before), personal(after));
        const changes: { before: AuditFields; after: AuditFields } = {
          before: { ...details?.before, ...hidden.before },
          after: { ...details?.after, ...hidden.after },
        };
        if (Object.keys(changes.after).length > 0) {
          await writeAudit(tx, ctx, {
            action: 'lead.updated',
            entityType: 'lead',
            entityId: after.id,
            entityLabel: after.fullName,
            ...changes,
          });
        }
        return toLeadDto(after);
      });
    },

    /**
     * Manual status change (WON is never accepted: it comes from a confirmed booking).
     * LOST stores the reason (LOST → LOST with another reason updates it) and cancels the
     * lead's pending follow-ups and scheduled visits; leaving LOST clears the reason.
     * Same status (and reason) → no change.
     */
    async setStatus(ctx: TenantContext, leadId: string, input: LeadStatusInput): Promise<LeadDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const lead = await lockLead(tx, ctx, leadId);
        assertLeadPermission(ctx, lead, 'crm.lead.edit');
        assertNotWon(lead);
        const lostReason = input.status === 'LOST' ? (input.lostReason ?? null) : null;
        if (lead.status === input.status && lead.lostReason === lostReason) {
          return toLeadDto(lead);
        }
        if (lead.version !== input.version) throw versionConflict();
        const updated = await tx.lead.updateMany({
          where: { id: lead.id, organizationId: ctx.organizationId, version: input.version },
          data: {
            status: input.status,
            lostReason,
            ...(lead.status !== input.status ? { statusChangedAt: new Date() } : {}),
            version: { increment: 1 },
          },
        });
        if (updated.count === 0) throw versionConflict();
        const closed =
          input.status === 'LOST' && lead.status !== 'LOST'
            ? await closeOutLead(tx, ctx, lead.id, 'Lead marked as lost')
            : null;
        await appendTimeline(tx, ctx, lead.id, [
          {
            type: 'STATUS_CHANGE',
            body:
              lead.status === input.status
                ? `Lost reason changed · Reason: ${lostReason ?? ''}`
                : statusChangeText(lead.status, input.status, lostReason),
          },
        ]);
        await writeAudit(tx, ctx, {
          action: 'lead.status_changed',
          entityType: 'lead',
          entityId: lead.id,
          entityLabel: lead.fullName,
          before: { status: lead.status, lostReason: lead.lostReason },
          after: { status: input.status, lostReason, ...closed },
        });
        return readLeadDto(tx, lead.id);
      });
    },

    /**
     * Needs `crm.lead.assign`; the new owner must be ACTIVE and able to see the lead.
     * The previous owner's PENDING follow-ups on this lead move with it (to the new
     * owner, or to you when unassigning) — otherwise they would stay with someone who
     * may no longer see the lead and nobody would be reminded.
     */
    async assign(ctx: TenantContext, leadId: string, input: LeadAssignInput): Promise<LeadDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const lead = await lockLead(tx, ctx, leadId);
        assertLeadPermission(ctx, lead, 'crm.lead.assign');
        assertNotWon(lead);
        if (lead.assignedMemberId === input.memberId) return toLeadDto(lead);
        if (lead.version !== input.version) throw versionConflict();
        const target = input.memberId
          ? await assertCanWorkOnLead(
              tx,
              ctx,
              input.memberId,
              { ...lead, assignedMemberId: input.memberId },
              'memberId',
            )
          : null;
        const updated = await tx.lead.updateMany({
          where: { id: lead.id, organizationId: ctx.organizationId, version: input.version },
          data: { assignedMemberId: target?.id ?? null, version: { increment: 1 } },
        });
        if (updated.count === 0) throw versionConflict();
        const moved = lead.assignedMemberId
          ? await tx.followUp.updateMany({
              where: {
                organizationId: ctx.organizationId,
                leadId: lead.id,
                status: 'PENDING',
                assignedMemberId: lead.assignedMemberId,
              },
              data: { assignedMemberId: target?.id ?? ctx.memberId },
            })
          : { count: 0 };
        const previous = lead.assignedTo ? toMemberRef(lead.assignedTo).name : null;
        const receiver = target?.name ?? ctx.memberName;
        await appendTimeline(tx, ctx, lead.id, [
          {
            type: 'ASSIGNMENT',
            body:
              assignmentText(previous, target?.name ?? null) +
              (moved.count > 0
                ? ` · ${moved.count} pending follow-up${moved.count === 1 ? '' : 's'} moved to ${receiver}`
                : ''),
          },
        ]);
        await writeAudit(tx, ctx, {
          action: 'lead.assigned',
          entityType: 'lead',
          entityId: lead.id,
          entityLabel: lead.fullName,
          before: { assignedTo: previous },
          after: {
            assignedTo: target?.name ?? null,
            ...(moved.count > 0 ? { followUpsMovedTo: receiver, followUpsMoved: moved.count } : {}),
          },
        });
        return readLeadDto(tx, lead.id);
      });
    },

    /**
     * Soft delete: the lead disappears everywhere (lists, duplicates, follow-ups, visits)
     * but is kept for history. Converted leads stay (their customer refers to them).
     * Pending follow-ups and scheduled site visits are cancelled (closeOutLead).
     */
    async remove(ctx: TenantContext, leadId: string): Promise<void> {
      await withTenant(prisma, ctx, async (tx) => {
        const lead = await lockLead(tx, ctx, leadId);
        assertLeadPermission(ctx, lead, 'crm.lead.delete');
        assertNotWon(lead);
        if (lead.customerId) {
          throw invalidState('This lead has been converted to a customer and cannot be deleted.');
        }
        await tx.lead.update({
          where: { id: lead.id },
          data: { deletedAt: new Date(), version: { increment: 1 } },
          select: { id: true },
        });
        const cancelled = await closeOutLead(tx, ctx, lead.id, 'Lead deleted');
        await writeAudit(tx, ctx, {
          action: 'lead.deleted',
          entityType: 'lead',
          entityId: lead.id,
          entityLabel: lead.fullName,
          before: {
            ...leadAuditFields(lead),
            status: lead.status,
            assignedTo: lead.assignedTo ? toMemberRef(lead.assignedTo).name : null,
          },
          after: { ...cancelled },
        });
      });
    },

    /**
     * Convert into a NEW customer (organization-wide `customer.create`) or link an
     * EXISTING, non-archived one (`customer.view`). The status is unchanged (WON comes
     * from a confirmed booking in Phase 6.3).
     */
    async convert(ctx: TenantContext, leadId: string, input: LeadConvertInput): Promise<LeadDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const lead = await lockLead(tx, ctx, leadId);
        assertLeadPermission(ctx, lead, 'crm.lead.edit');
        const needed: PermissionKey = input.mode === 'new' ? 'customer.create' : 'customer.view';
        if (!ctx.permissions.has(needed)) {
          throw forbidden(
            input.mode === 'new'
              ? 'You do not have permission to create customers.'
              : 'You do not have permission to view customers.',
          );
        }
        if (lead.customerId) throw invalidState('This lead is already converted to a customer.');
        assertNotWon(lead);
        if (lead.version !== input.version) throw versionConflict();

        let customer: { id: string; customerCode: string; fullName: string };
        if (input.mode === 'new') {
          // leadConvertSchema requires the customer fields in this mode.
          customer = await createCustomerRecord(tx, ctx, input.customer, { fromLeadId: lead.id });
        } else {
          if (!input.customerId) throw invalidField('customerId', 'Choose the customer');
          // Row lock (lead first, then customer — the customers module never locks leads):
          // the customer cannot be archived between this check and the link.
          await lockCustomer(tx, ctx.organizationId, input.customerId);
          const existing = await tx.customer.findFirst({
            where: { id: input.customerId, organizationId: ctx.organizationId },
            select: { id: true, customerCode: true, fullName: true, archivedAt: true },
          });
          if (!existing) throw new NotFoundError('Customer not found.');
          if (existing.archivedAt) {
            throw invalidState('This customer is archived and cannot be linked to a lead.');
          }
          customer = existing;
        }

        const updated = await tx.lead.updateMany({
          where: {
            id: lead.id,
            organizationId: ctx.organizationId,
            version: input.version,
            customerId: null,
          },
          data: { customerId: customer.id, convertedAt: new Date(), version: { increment: 1 } },
        });
        if (updated.count === 0) throw versionConflict();
        const label = `${customer.customerCode} · ${customer.fullName}`;
        await appendTimeline(tx, ctx, lead.id, [
          {
            type: 'CONVERSION',
            body:
              input.mode === 'new'
                ? `Converted to new customer ${label}`
                : `Linked to existing customer ${label}`,
          },
        ]);
        await writeAudit(tx, ctx, {
          action: 'lead.converted',
          entityType: 'lead',
          entityId: lead.id,
          entityLabel: lead.fullName,
          after: {
            customer: `${customer.customerCode} ${customer.fullName}`,
            mode: input.mode === 'new' ? 'new customer' : 'existing customer',
          },
        });
        return readLeadDto(tx, lead.id);
      });
    },

    /**
     * Who a lead in `projectId` (or without a project) may be assigned to. Needs
     * `crm.lead.assign` there; the project must exist and be visible (404 otherwise).
     */
    async assignableMembers(ctx: TenantContext, projectId?: string): Promise<MemberRefDto[]> {
      return withTenant(prisma, ctx, async (tx) => {
        if (projectId) {
          const project = await tx.project.findFirst({
            where: { id: projectId, organizationId: ctx.organizationId },
            select: { id: true },
          });
          const visibleWith: PermissionKey[] = ['project.view', 'property.view', 'crm.lead.assign'];
          if (!project || !visibleWith.some((k) => hasProjectPermission(ctx, project.id, k))) {
            throw new NotFoundError('Project not found.');
          }
          assertLeadPermissionInProject(ctx, project.id, 'crm.lead.assign');
        } else if (!ctx.permissions.has('crm.lead.assign')) {
          throw forbidden('Choose a project: you may assign leads only within your projects.');
        }
        return listLeadOwners(tx, ctx, projectId ?? null);
      });
    },
  };
}
