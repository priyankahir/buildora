import {
  CRM_LABELS,
  type CursorPageMeta,
  type LeadStatus,
  type MemberRefDto,
  type SiteVisitDto,
  type SiteVisitInput,
  type SiteVisitListQuery,
  type SiteVisitStatus,
  type SiteVisitUpdateInput,
} from '@buildora/shared';
import type { Prisma, PrismaClient } from '../../database/prisma.js';
import { withTenant, type TenantTx } from '../../database/tenant.js';
import { NotFoundError } from '../../shared/errors/app-error.js';
import { uuidv7 } from '../../shared/ids.js';
import type { TenantContext } from '../../types/context.js';
import { diffFields, writeAudit } from '../audit/audit.writer.js';
import { versionConflict } from '../projects/projects.service.js';
import { decodeCursor, toKeysetPage } from './crm-cursor.js';
import {
  appendTimeline,
  assertNotWon,
  assertOpen,
  autoMoveStatus,
  invalidState,
  iso,
  loadTargetProject,
  loadVisibleLead,
  lockLead,
  lockLeadOf,
  memberRefSelect,
  redactedChanges,
  toMemberRef,
} from './crm-common.js';
import { assertActiveMember } from './crm-members.js';
import { formatInZone, loadOrgTimeZone, zonedDayBounds } from './crm-time.js';
import {
  assertLeadPermission,
  assertLeadPermissionInProject,
  leadVisibilityWhere,
} from './lead-access.js';

const siteVisitSelect = {
  id: true,
  leadId: true,
  scheduledAt: true,
  status: true,
  feedback: true,
  completedAt: true,
  version: true,
  createdAt: true,
  // projectId: the LEAD's project (permissions follow it), not the visited project.
  lead: { select: { id: true, fullName: true, phone: true, projectId: true } },
  project: { select: { id: true, code: true, name: true } },
  conductedBy: memberRefSelect,
  createdBy: memberRefSelect,
} satisfies Prisma.SiteVisitSelect;

type SiteVisitRow = Prisma.SiteVisitGetPayload<{ select: typeof siteVisitSelect }>;

/** Scheduling a visit moves these early-stage leads to SITE_VISIT_SCHEDULED. */
const BEFORE_VISIT: readonly LeadStatus[] = ['NEW', 'CONTACTED', 'QUALIFIED'];
const MAX_PER_LEAD = 100;

function toSiteVisitDto(r: SiteVisitRow): SiteVisitDto {
  return {
    id: r.id,
    lead: r.lead,
    project: r.project,
    scheduledAt: r.scheduledAt.toISOString(),
    status: r.status,
    conductedBy: r.conductedBy ? toMemberRef(r.conductedBy) : null,
    feedback: r.feedback,
    completedAt: iso(r.completedAt),
    createdBy: toMemberRef(r.createdBy),
    version: r.version,
    createdAt: r.createdAt.toISOString(),
  };
}

async function readSiteVisit(tx: TenantTx, id: string): Promise<SiteVisitRow> {
  return tx.siteVisit.findFirstOrThrow({ where: { id }, select: siteVisitSelect });
}

function statusText(project: string, status: SiteVisitStatus, feedback: string | null): string {
  switch (status) {
    case 'COMPLETED':
      return `Site visit to ${project} completed${feedback ? `: ${feedback}` : ''}`;
    case 'CANCELLED':
      return `Site visit to ${project} cancelled`;
    case 'NO_SHOW':
      return `Site visit to ${project}: the customer did not come`;
    case 'SCHEDULED':
      return `Site visit to ${project} scheduled again`;
  }
}

/** Site visits: scheduling and recording them also moves the lead along the pipeline. */
export function createSiteVisitsService(prisma: PrismaClient) {
  return {
    /** Most recent first. */
    async listForLead(ctx: TenantContext, leadId: string): Promise<SiteVisitDto[]> {
      return withTenant(prisma, ctx, async (tx) => {
        const lead = await loadVisibleLead(tx, ctx, leadId);
        const rows = await tx.siteVisit.findMany({
          where: { organizationId: ctx.organizationId, leadId: lead.id },
          select: siteVisitSelect,
          orderBy: [{ scheduledAt: 'desc' }, { id: 'desc' }],
          take: MAX_PER_LEAD,
        });
        return rows.map(toSiteVisitDto);
      });
    },

    /**
     * Schedule a visit to a project (it must be active, visible, and the member must hold
     * `crm.site_visit.manage` there). The conductor defaults to the lead's owner (or
     * yourself) and must be an ACTIVE member.
     */
    async schedule(
      ctx: TenantContext,
      leadId: string,
      input: SiteVisitInput,
    ): Promise<SiteVisitDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const lead = await lockLead(tx, ctx, leadId);
        assertLeadPermission(ctx, lead, 'crm.site_visit.manage');
        assertOpen(lead);
        const project = await loadTargetProject(tx, ctx, input.projectId, 'crm.site_visit.manage');

        let conductor: MemberRefDto;
        if (input.conductedByMemberId) {
          conductor = await assertActiveMember(
            tx,
            ctx,
            input.conductedByMemberId,
            'conductedByMemberId',
          );
        } else {
          const owner = lead.assignedMemberId
            ? await tx.organizationMember.findFirst({
                where: {
                  id: lead.assignedMemberId,
                  organizationId: ctx.organizationId,
                  status: 'ACTIVE',
                },
                select: { id: true },
              })
            : null;
          conductor =
            owner && lead.assignedTo
              ? toMemberRef(lead.assignedTo)
              : { id: ctx.memberId, name: ctx.memberName };
        }

        const scheduledAt = new Date(input.scheduledAt);
        const id = uuidv7();
        await tx.siteVisit.create({
          data: {
            id,
            organizationId: ctx.organizationId,
            leadId: lead.id,
            projectId: project.id,
            scheduledAt,
            conductedByMemberId: conductor.id,
            createdByMemberId: ctx.memberId,
          },
          select: { id: true },
        });
        const zone = await loadOrgTimeZone(tx, ctx.organizationId);
        await appendTimeline(tx, ctx, lead.id, [
          {
            type: 'SITE_VISIT',
            body: `Site visit to ${project.name} scheduled for ${formatInZone(scheduledAt, zone)} · conducted by ${conductor.name}`,
          },
        ]);
        await writeAudit(tx, ctx, {
          action: 'site_visit.scheduled',
          entityType: 'site_visit',
          entityId: id,
          entityLabel: `${lead.fullName} · ${project.name}`,
          after: {
            lead: lead.fullName,
            project: project.name,
            scheduledAt: scheduledAt.toISOString(),
            conductedBy: conductor.name,
          },
        });
        if (BEFORE_VISIT.includes(lead.status)) {
          await autoMoveStatus(tx, ctx, lead, 'SITE_VISIT_SCHEDULED', 'Site visit scheduled');
        }
        return toSiteVisitDto(await readSiteVisit(tx, id));
      });
    },

    /**
     * Reschedule, record the outcome (COMPLETED / CANCELLED / NO_SHOW) or the feedback.
     * Only SCHEDULED visits may change status or time; the feedback of a recorded visit
     * may still be written. Completing moves a SITE_VISIT_SCHEDULED lead to
     * SITE_VISIT_DONE. PUT semantics: `feedback` replaces the stored text.
     */
    async update(
      ctx: TenantContext,
      siteVisitId: string,
      input: SiteVisitUpdateInput,
    ): Promise<SiteVisitDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const ref = await tx.siteVisit.findFirst({
          where: { id: siteVisitId, organizationId: ctx.organizationId },
          select: { leadId: true },
        });
        if (!ref) throw new NotFoundError('Site visit not found.');
        const lead = await lockLeadOf(tx, ctx, ref.leadId, 'Site visit not found.');
        assertLeadPermission(ctx, lead, 'crm.site_visit.manage');
        assertNotWon(lead);
        const before = await readSiteVisit(tx, siteVisitId);
        // The VISITED project too (as when scheduling): a member scoped to the lead's
        // project must not change visits to projects they cannot work in.
        assertLeadPermissionInProject(ctx, before.project.id, 'crm.site_visit.manage');
        if (before.version !== input.version) throw versionConflict();

        const scheduledAt = input.scheduledAt ? new Date(input.scheduledAt) : before.scheduledAt;
        const feedback = input.feedback ?? null;
        const statusChanged = input.status !== before.status;
        const rescheduled = scheduledAt.getTime() !== before.scheduledAt.getTime();
        if (before.status !== 'SCHEDULED' && (statusChanged || rescheduled)) {
          throw invalidState(
            `This visit is already ${CRM_LABELS.siteVisitStatus[before.status].toLowerCase()}; only scheduled visits can change status or time.`,
          );
        }
        if (!statusChanged && !rescheduled && feedback === before.feedback) {
          return toSiteVisitDto(before);
        }

        const updated = await tx.siteVisit.updateMany({
          where: { id: before.id, organizationId: ctx.organizationId, version: input.version },
          data: {
            status: input.status,
            scheduledAt,
            feedback,
            completedAt: input.status === 'COMPLETED' ? (before.completedAt ?? new Date()) : null,
            version: { increment: 1 },
          },
        });
        if (updated.count === 0) throw versionConflict();
        const after = await readSiteVisit(tx, before.id);

        const zone = await loadOrgTimeZone(tx, ctx.organizationId);
        if (statusChanged || rescheduled) {
          await appendTimeline(tx, ctx, lead.id, [
            {
              type: 'SITE_VISIT',
              body: statusChanged
                ? statusText(after.project.name, after.status, after.feedback)
                : `Site visit to ${after.project.name} rescheduled to ${formatInZone(scheduledAt, zone)}`,
            },
          ]);
        }
        const details = diffFields(
          { status: before.status, scheduledAt: before.scheduledAt.toISOString() },
          { status: after.status, scheduledAt: after.scheduledAt.toISOString() },
        );
        const text = redactedChanges(
          ['feedback'],
          { feedback: before.feedback },
          { feedback: after.feedback },
        );
        await writeAudit(tx, ctx, {
          action: 'site_visit.updated',
          entityType: 'site_visit',
          entityId: after.id,
          entityLabel: `${lead.fullName} · ${after.project.name}`,
          before: { ...details?.before, ...text.before },
          after: { ...details?.after, ...text.after },
        });
        if (
          statusChanged &&
          after.status === 'COMPLETED' &&
          lead.status === 'SITE_VISIT_SCHEDULED'
        ) {
          await autoMoveStatus(tx, ctx, lead, 'SITE_VISIT_DONE', 'Site visit completed');
        }
        return toSiteVisitDto(after);
      });
    },

    /** Visits on leads the member can see, soonest first. `upcoming` = from today on. */
    async list(
      ctx: TenantContext,
      query: SiteVisitListQuery,
    ): Promise<{ items: SiteVisitDto[]; meta: CursorPageMeta }> {
      const cursor = query.cursor ? decodeCursor(query.cursor) : null;
      return withTenant(prisma, ctx, async (tx) => {
        const and: Prisma.SiteVisitWhereInput[] = [];
        if (query.upcoming) {
          const zone = await loadOrgTimeZone(tx, ctx.organizationId);
          and.push({ scheduledAt: { gte: zonedDayBounds(new Date(), zone).startOfToday } });
        }
        if (cursor) {
          and.push({
            OR: [
              { scheduledAt: { gt: cursor.at } },
              { scheduledAt: cursor.at, id: { gt: cursor.id } },
            ],
          });
        }
        const rows = await tx.siteVisit.findMany({
          where: {
            organizationId: ctx.organizationId,
            ...(query.projectId ? { projectId: query.projectId } : {}),
            ...(query.status?.length ? { status: { in: query.status } } : {}),
            lead: { is: { deletedAt: null, AND: [leadVisibilityWhere(ctx)] } },
            AND: and,
          },
          select: siteVisitSelect,
          orderBy: [{ scheduledAt: 'asc' }, { id: 'asc' }],
          take: query.pageSize + 1,
        });
        const page = toKeysetPage(rows, query.pageSize, (r) => r.scheduledAt);
        return { meta: page.meta, items: page.items.map(toSiteVisitDto) };
      });
    },
  };
}
