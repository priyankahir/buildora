import {
  ErrorCode,
  type CursorPageMeta,
  type FollowUpCompleteInput,
  type FollowUpDto,
  type FollowUpInput,
  type FollowUpListQuery,
  type MemberRefDto,
} from '@buildora/shared';
import type { Prisma, PrismaClient } from '../../database/prisma.js';
import { withTenant, type TenantTx } from '../../database/tenant.js';
import { AppError, NotFoundError } from '../../shared/errors/app-error.js';
import { uuidv7 } from '../../shared/ids.js';
import type { TenantContext } from '../../types/context.js';
import { decodeCursor, toKeysetPage } from './crm-cursor.js';
import {
  appendTimeline,
  assertNotWon,
  assertOpen,
  invalidState,
  iso,
  loadVisibleLead,
  lockLead,
  lockLeadOf,
  memberRefSelect,
  refreshNextFollowUp,
  toMemberRef,
} from './crm-common.js';
import { assertCanWorkOnLead, memberCanSeeLead } from './crm-members.js';
import { dueRange, formatInZone, loadOrgTimeZone, zonedDayBounds } from './crm-time.js';
import { assertLeadPermission, hasLeadPermission, leadVisibilityWhere } from './lead-access.js';

const followUpSelect = {
  id: true,
  dueAt: true,
  note: true,
  status: true,
  outcome: true,
  completedAt: true,
  createdAt: true,
  // projectId: the LEAD's project, so the UI can gate actions per project.
  lead: { select: { id: true, fullName: true, phone: true, status: true, projectId: true } },
  assignedTo: memberRefSelect,
  createdBy: memberRefSelect,
  completedBy: memberRefSelect,
} satisfies Prisma.FollowUpSelect;

type FollowUpRow = Prisma.FollowUpGetPayload<{ select: typeof followUpSelect }>;

/** A lead never has this many follow-ups; bounds the per-lead panel. */
const MAX_PER_LEAD = 100;

function toFollowUpDto(r: FollowUpRow): FollowUpDto {
  return {
    id: r.id,
    lead: r.lead,
    dueAt: r.dueAt.toISOString(),
    note: r.note,
    status: r.status,
    outcome: r.outcome,
    assignedTo: toMemberRef(r.assignedTo),
    createdBy: toMemberRef(r.createdBy),
    completedBy: r.completedBy ? toMemberRef(r.completedBy) : null,
    completedAt: iso(r.completedAt),
    createdAt: r.createdAt.toISOString(),
  };
}

async function readFollowUp(tx: TenantTx, id: string): Promise<FollowUpDto> {
  return toFollowUpDto(
    await tx.followUp.findFirstOrThrow({ where: { id }, select: followUpSelect }),
  );
}

/** Follow-ups (reminders to call back): they drive the lead's `nextFollowUpAt`. */
export function createFollowUpsService(prisma: PrismaClient) {
  return {
    /** Pending first (soonest first), then done / cancelled (most recent first). */
    async listForLead(ctx: TenantContext, leadId: string): Promise<FollowUpDto[]> {
      return withTenant(prisma, ctx, async (tx) => {
        const lead = await loadVisibleLead(tx, ctx, leadId);
        const where = { organizationId: ctx.organizationId, leadId: lead.id };
        const pending = await tx.followUp.findMany({
          where: { ...where, status: 'PENDING' },
          select: followUpSelect,
          orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
          take: MAX_PER_LEAD,
        });
        const closed = await tx.followUp.findMany({
          where: { ...where, status: { not: 'PENDING' } },
          select: followUpSelect,
          orderBy: [{ completedAt: 'desc' }, { id: 'desc' }],
          take: MAX_PER_LEAD,
        });
        return [...pending, ...closed].map(toFollowUpDto);
      });
    },

    /**
     * Schedule a follow-up on an open lead. It goes to the lead's owner by default (or
     * to yourself when the lead has no owner who could act on it); giving it to anyone
     * else needs `crm.lead.assign`. Whoever gets it must be able to see the lead.
     */
    async create(ctx: TenantContext, leadId: string, input: FollowUpInput): Promise<FollowUpDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const lead = await lockLead(tx, ctx, leadId);
        assertLeadPermission(ctx, lead, 'crm.lead.edit');
        assertOpen(lead);

        let assignee: MemberRefDto;
        if (input.assignedMemberId) {
          const someoneElse =
            input.assignedMemberId !== ctx.memberId &&
            input.assignedMemberId !== lead.assignedMemberId;
          if (someoneElse && !hasLeadPermission(ctx, lead, 'crm.lead.assign')) {
            throw new AppError(
              ErrorCode.FORBIDDEN,
              'Only members who may assign leads can give a follow-up to someone else.',
              { details: [{ field: 'assignedMemberId', message: 'Not allowed' }] },
            );
          }
          assignee = await assertCanWorkOnLead(
            tx,
            ctx,
            input.assignedMemberId,
            lead,
            'assignedMemberId',
          );
        } else if (
          lead.assignedTo &&
          lead.assignedTo.id !== ctx.memberId &&
          (await memberCanSeeLead(tx, ctx, lead.assignedTo.id, lead)) === true
        ) {
          assignee = toMemberRef(lead.assignedTo);
        } else {
          assignee = { id: ctx.memberId, name: ctx.memberName };
        }

        const dueAt = new Date(input.dueAt);
        const id = uuidv7();
        await tx.followUp.create({
          data: {
            id,
            organizationId: ctx.organizationId,
            leadId: lead.id,
            dueAt,
            note: input.note ?? null,
            assignedMemberId: assignee.id,
            createdByMemberId: ctx.memberId,
          },
          select: { id: true },
        });
        await refreshNextFollowUp(tx, ctx, lead.id);
        const zone = await loadOrgTimeZone(tx, ctx.organizationId);
        const note = input.note ? ` · ${input.note}` : '';
        await appendTimeline(tx, ctx, lead.id, [
          {
            type: 'FOLLOW_UP',
            body: `Follow-up scheduled for ${formatInZone(dueAt, zone)} · assigned to ${assignee.name}${note}`,
          },
        ]);
        return readFollowUp(tx, id);
      });
    },

    /** Mark a PENDING follow-up done (with the outcome) or cancel it. */
    async complete(
      ctx: TenantContext,
      followUpId: string,
      input: FollowUpCompleteInput,
    ): Promise<FollowUpDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const ref = await tx.followUp.findFirst({
          where: { id: followUpId, organizationId: ctx.organizationId },
          select: { leadId: true },
        });
        if (!ref) throw new NotFoundError('Follow-up not found.');
        const lead = await lockLeadOf(tx, ctx, ref.leadId, 'Follow-up not found.');
        assertLeadPermission(ctx, lead, 'crm.lead.edit');
        assertNotWon(lead);
        // Re-read under the lead lock: a concurrent completion has either committed or not.
        const followUp = await tx.followUp.findFirstOrThrow({
          where: { id: followUpId, organizationId: ctx.organizationId },
          select: { id: true, status: true },
        });
        if (followUp.status !== 'PENDING') throw invalidState('This follow-up is already closed.');
        await tx.followUp.update({
          where: { id: followUp.id },
          data: {
            status: input.status,
            outcome: input.outcome ?? null,
            completedAt: new Date(),
            completedByMemberId: ctx.memberId,
          },
          select: { id: true },
        });
        await refreshNextFollowUp(tx, ctx, lead.id);
        const verb = input.status === 'DONE' ? 'Follow-up done' : 'Follow-up cancelled';
        await appendTimeline(tx, ctx, lead.id, [
          { type: 'FOLLOW_UP', body: input.outcome ? `${verb}: ${input.outcome}` : verb },
        ]);
        return readFollowUp(tx, followUp.id);
      });
    },

    /**
     * Follow-ups on leads the member can see (never on deleted leads), soonest first.
     * `due` buckets use calendar days in the organization's time zone.
     */
    async list(
      ctx: TenantContext,
      query: FollowUpListQuery,
    ): Promise<{ items: FollowUpDto[]; meta: CursorPageMeta }> {
      const cursor = query.cursor ? decodeCursor(query.cursor) : null;
      return withTenant(prisma, ctx, async (tx) => {
        const and: Prisma.FollowUpWhereInput[] = [];
        if (query.due) {
          const zone = await loadOrgTimeZone(tx, ctx.organizationId);
          and.push({ dueAt: dueRange(query.due, zonedDayBounds(new Date(), zone)) });
        }
        if (cursor) {
          and.push({
            OR: [{ dueAt: { gt: cursor.at } }, { dueAt: cursor.at, id: { gt: cursor.id } }],
          });
        }
        const rows = await tx.followUp.findMany({
          where: {
            organizationId: ctx.organizationId,
            status: query.status,
            ...(query.scope === 'mine' ? { assignedMemberId: ctx.memberId } : {}),
            lead: { is: { deletedAt: null, AND: [leadVisibilityWhere(ctx)] } },
            AND: and,
          },
          select: followUpSelect,
          orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
          take: query.pageSize + 1,
        });
        const page = toKeysetPage(rows, query.pageSize, (r) => r.dueAt);
        return { meta: page.meta, items: page.items.map(toFollowUpDto) };
      });
    },
  };
}
