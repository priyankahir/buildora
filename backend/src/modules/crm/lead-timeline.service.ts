import {
  ACTIVITY_DELETE_WINDOW_HOURS,
  CONTACT_ACTIVITY_TYPES,
  CRM_LABELS,
  ErrorCode,
  MANUAL_ACTIVITY_TYPES,
  type CursorPageMeta,
  type LeadActivityDto,
  type LeadActivityInput,
  type LeadActivityType,
} from '@buildora/shared';
import type { Prisma, PrismaClient } from '../../database/prisma.js';
import { withTenant } from '../../database/tenant.js';
import { AppError, NotFoundError } from '../../shared/errors/app-error.js';
import type { TenantContext } from '../../types/context.js';
import { writeAudit } from '../audit/audit.writer.js';
import { decodeCursor, toKeysetPage } from './crm-cursor.js';
import {
  assertNotWon,
  autoMoveStatus,
  bumpLastActivity,
  invalidState,
  loadVisibleLead,
  lockLead,
  memberRefSelect,
  refreshLastActivity,
  timelineId,
  toMemberRef,
} from './crm-common.js';
import { assertLeadPermission, hasLeadPermission } from './lead-access.js';

const activitySelect = {
  id: true,
  leadId: true,
  type: true,
  body: true,
  occurredAt: true,
  createdAt: true,
  createdByMemberId: true,
  createdBy: memberRefSelect,
} satisfies Prisma.LeadActivitySelect;

type ActivityRow = Prisma.LeadActivityGetPayload<{ select: typeof activitySelect }>;

const DELETE_WINDOW_MS = ACTIVITY_DELETE_WINDOW_HOURS * 60 * 60 * 1000;

const isManual = (type: LeadActivityType) =>
  (MANUAL_ACTIVITY_TYPES as readonly LeadActivityType[]).includes(type);

/** Own manual entry, still inside the delete window (and you may still edit the lead). */
function deletable(row: ActivityRow, ctx: TenantContext, canEdit: boolean, now: number): boolean {
  return (
    canEdit &&
    row.createdByMemberId === ctx.memberId &&
    isManual(row.type) &&
    now - row.createdAt.getTime() < DELETE_WINDOW_MS
  );
}

function toActivityDto(row: ActivityRow, canDelete: boolean): LeadActivityDto {
  return {
    id: row.id,
    leadId: row.leadId,
    type: row.type,
    body: row.body,
    occurredAt: row.occurredAt.toISOString(),
    createdBy: toMemberRef(row.createdBy),
    canDelete,
    createdAt: row.createdAt.toISOString(),
  };
}

export interface TimelineQuery {
  pageSize: number;
  cursor?: string | undefined;
}

/** The lead timeline: manual entries (notes, calls …) and the ones the system writes. */
export function createLeadTimelineService(prisma: PrismaClient) {
  return {
    /** Newest first by occurrence time (then id). */
    async list(
      ctx: TenantContext,
      leadId: string,
      query: TimelineQuery,
    ): Promise<{ items: LeadActivityDto[]; meta: CursorPageMeta }> {
      const cursor = query.cursor ? decodeCursor(query.cursor) : null;
      return withTenant(prisma, ctx, async (tx) => {
        const lead = await loadVisibleLead(tx, ctx, leadId);
        const rows = await tx.leadActivity.findMany({
          where: {
            organizationId: ctx.organizationId,
            leadId: lead.id,
            ...(cursor
              ? {
                  OR: [
                    { occurredAt: { lt: cursor.at } },
                    { occurredAt: cursor.at, id: { lt: cursor.id } },
                  ],
                }
              : {}),
          },
          select: activitySelect,
          orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
          take: query.pageSize + 1,
        });
        const page = toKeysetPage(rows, query.pageSize, (r) => r.occurredAt);
        const canEdit = hasLeadPermission(ctx, lead, 'crm.lead.edit');
        const now = Date.now();
        return {
          meta: page.meta,
          items: page.items.map((r) => toActivityDto(r, deletable(r, ctx, canEdit, now))),
        };
      });
    },

    /**
     * Log a note, call, email, WhatsApp or meeting. The first CONTACT logged on a NEW
     * lead moves it to CONTACTED (timeline entry + audit, like a manual change).
     */
    async create(
      ctx: TenantContext,
      leadId: string,
      input: LeadActivityInput,
    ): Promise<LeadActivityDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const lead = await lockLead(tx, ctx, leadId);
        assertLeadPermission(ctx, lead, 'crm.lead.edit');
        assertNotWon(lead);
        const occurredAt = input.occurredAt ? new Date(input.occurredAt) : new Date();
        const row = await tx.leadActivity.create({
          data: {
            id: timelineId(),
            organizationId: ctx.organizationId,
            leadId: lead.id,
            type: input.type,
            body: input.body,
            occurredAt,
            createdByMemberId: ctx.memberId,
          },
          select: activitySelect,
        });
        await bumpLastActivity(tx, ctx, lead.id, occurredAt);
        if (lead.status === 'NEW' && CONTACT_ACTIVITY_TYPES.includes(input.type)) {
          await autoMoveStatus(
            tx,
            ctx,
            lead,
            'CONTACTED',
            `${CRM_LABELS.activityType[input.type]} logged`,
          );
        }
        return toActivityDto(row, true);
      });
    },

    /**
     * Authors may delete their own manual entries for ACTIVITY_DELETE_WINDOW_HOURS (to
     * fix mistakes). System entries are permanent. The audit record keeps the type and
     * times, never the text (which may hold personal data the author meant to remove).
     */
    async remove(ctx: TenantContext, leadId: string, activityId: string): Promise<void> {
      await withTenant(prisma, ctx, async (tx) => {
        const lead = await lockLead(tx, ctx, leadId);
        assertLeadPermission(ctx, lead, 'crm.lead.edit');
        assertNotWon(lead);
        const activity = await tx.leadActivity.findFirst({
          where: { id: activityId, organizationId: ctx.organizationId, leadId: lead.id },
          select: activitySelect,
        });
        if (!activity) throw new NotFoundError('Timeline entry not found.');
        if (!isManual(activity.type)) {
          throw invalidState('Entries written by the system cannot be deleted.');
        }
        if (activity.createdByMemberId !== ctx.memberId) {
          throw new AppError(
            ErrorCode.FORBIDDEN,
            'Only the person who wrote this entry can delete it.',
          );
        }
        if (Date.now() - activity.createdAt.getTime() >= DELETE_WINDOW_MS) {
          throw invalidState(
            `Timeline entries can only be deleted within ${ACTIVITY_DELETE_WINDOW_HOURS} hours.`,
          );
        }
        await tx.leadActivity.deleteMany({
          where: { id: activity.id, organizationId: ctx.organizationId },
        });
        await refreshLastActivity(tx, ctx, lead.id);
        await writeAudit(tx, ctx, {
          action: 'lead_activity.deleted',
          entityType: 'lead',
          entityId: lead.id,
          entityLabel: lead.fullName,
          before: {
            type: CRM_LABELS.activityType[activity.type],
            occurredAt: activity.occurredAt.toISOString(),
            loggedAt: activity.createdAt.toISOString(),
          },
        });
      });
    },
  };
}
