import {
  ErrorCode,
  type ApprovalDecisionInput,
  type ApprovalEntityType,
  type ApprovalListQuery,
  type ApprovalRequestDto,
  type CursorPageMeta,
} from '@buildora/shared';
import type { Prisma, PrismaClient } from '../../database/prisma.js';
import { withTenant, type TenantTx } from '../../database/tenant.js';
import { AppError, NotFoundError } from '../../shared/errors/app-error.js';
import type { TenantContext } from '../../types/context.js';
import { writeAudit } from '../audit/audit.writer.js';
import { versionConflict } from '../projects/projects.service.js';
import {
  canSeeRequest,
  loadGrants,
  toRequestDto,
  whyCannotAct,
  type RoleGrant,
} from './approval-engine.js';
import {
  findRequest,
  listRequests,
  lockRequestRow,
  type RequestRow,
} from './approvals.repository.js';

/**
 * What a module does when its document's approval completes. Both run inside the
 * decision's transaction, after the request row is locked; they lock the document,
 * check it still waits and apply the outcome (and may throw, e.g. INSUFFICIENT_STOCK,
 * which rolls the decision back).
 */
export interface ApprovalHandler {
  onApproved(tx: TenantTx, ctx: TenantContext, entityId: string): Promise<void>;
  onRejected(tx: TenantTx, ctx: TenantContext, entityId: string, reason: string): Promise<void>;
}

export type ApprovalHandlers = Partial<Record<ApprovalEntityType, ApprovalHandler>>;

const notFound = () => new NotFoundError('Approval request not found.');

/** Most pending requests checked for "waiting for me" in one call. */
const MAX_PENDING_SCAN = 500;

export function createApprovalsService(deps: { prisma: PrismaClient; handlers: ApprovalHandlers }) {
  const { prisma, handlers } = deps;

  async function visibleRequest(tx: TenantTx, ctx: TenantContext, grants: RoleGrant[], id: string) {
    const row = await findRequest(tx, ctx.organizationId, id);
    if (!row || !canSeeRequest(ctx, grants, row)) throw notFound();
    return row;
  }

  return {
    /**
     * mine: waiting for the caller now (newest first, one page); requested: the caller's
     * own requests; all: every request (org.settings.manage).
     */
    async list(
      ctx: TenantContext,
      query: ApprovalListQuery,
    ): Promise<{ items: ApprovalRequestDto[]; meta: CursorPageMeta }> {
      if (query.scope === 'all' && !ctx.permissions.has('org.settings.manage')) {
        throw new AppError(ErrorCode.FORBIDDEN, 'You do not have permission to see all approvals.');
      }
      return withTenant(prisma, ctx, async (tx) => {
        const grants = await loadGrants(tx, ctx);
        const filter: Prisma.ApprovalRequestWhereInput = {
          ...(query.entityType ? { entityType: query.entityType } : {}),
          ...(query.status ? { status: query.status } : {}),
        };
        let rows: RequestRow[];
        if (query.scope === 'mine') {
          const pending = await listRequests(
            tx,
            ctx.organizationId,
            { ...filter, status: 'PENDING' },
            { cursor: query.cursor, take: MAX_PENDING_SCAN },
          );
          rows = pending
            .filter((r) => whyCannotAct(ctx, grants, r) === null)
            .slice(0, query.pageSize + 1);
        } else {
          rows = await listRequests(
            tx,
            ctx.organizationId,
            query.scope === 'requested' ? { ...filter, requestedByMemberId: ctx.memberId } : filter,
            { cursor: query.cursor, take: query.pageSize + 1 },
          );
        }
        const hasMore = rows.length > query.pageSize;
        const items = hasMore ? rows.slice(0, query.pageSize) : rows;
        return {
          items: items.map((r) => toRequestDto(ctx, grants, r)),
          meta: {
            pageSize: query.pageSize,
            hasMore,
            nextCursor: hasMore ? (items.at(-1)?.id ?? null) : null,
          },
        };
      });
    },

    /** How many requests wait for the caller (for the navigation badge). */
    async countMine(ctx: TenantContext): Promise<number> {
      return withTenant(prisma, ctx, async (tx) => {
        const grants = await loadGrants(tx, ctx);
        const pending = await listRequests(
          tx,
          ctx.organizationId,
          { status: 'PENDING' },
          { take: MAX_PENDING_SCAN },
        );
        return pending.filter((r) => whyCannotAct(ctx, grants, r) === null).length;
      });
    },

    async get(ctx: TenantContext, requestId: string): Promise<ApprovalRequestDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const grants = await loadGrants(tx, ctx);
        return toRequestDto(ctx, grants, await visibleRequest(tx, ctx, grants, requestId));
      });
    },

    /**
     * Approve or reject the current step. The last approval completes the document
     * (handler.onApproved); a rejection at any step rejects it (handler.onRejected).
     */
    async decide(
      ctx: TenantContext,
      requestId: string,
      input: ApprovalDecisionInput,
    ): Promise<ApprovalRequestDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const grants = await loadGrants(tx, ctx);
        await visibleRequest(tx, ctx, grants, requestId);
        await lockRequestRow(tx, ctx.organizationId, requestId);
        const request = await visibleRequest(tx, ctx, grants, requestId);
        if (request.version !== input.version) throw versionConflict();
        if (request.status !== 'PENDING') {
          throw new AppError(ErrorCode.INVALID_STATE, 'This request has already been decided.');
        }
        const why = whyCannotAct(ctx, grants, request);
        if (why) throw new AppError(ErrorCode.FORBIDDEN, why);
        const handler = handlers[request.entityType];
        if (!handler) throw new Error(`No approval handler for ${request.entityType}.`);
        const step = request.steps.find((s) => s.stepNo === request.currentStep);
        if (!step) throw new Error('Current step missing.');
        const now = new Date();
        const comment = input.comment?.trim() || null;

        await tx.approvalRequestStep.updateMany({
          where: { id: step.id, organizationId: ctx.organizationId },
          data: {
            status: input.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED',
            actedByMemberId: ctx.memberId,
            actedAt: now,
            comment,
          },
        });

        const next = request.steps.find((s) => s.stepNo === step.stepNo + 1);
        if (input.decision === 'REJECT') {
          await tx.approvalRequestStep.updateMany({
            where: { organizationId: ctx.organizationId, requestId: request.id, status: 'WAITING' },
            data: { status: 'CANCELLED' },
          });
          await finish(tx, ctx, request, 'REJECTED', now);
          await handler.onRejected(tx, ctx, request.entityId, comment ?? '');
          await writeAudit(tx, ctx, {
            action: 'approval.rejected',
            entityType: 'approval_request',
            entityId: request.id,
            entityLabel: request.entityLabel,
            after: { step: step.stepNo, approver: step.approverLabel, reason: comment },
          });
        } else if (next) {
          await tx.approvalRequestStep.updateMany({
            where: { id: next.id, organizationId: ctx.organizationId },
            data: { status: 'PENDING' },
          });
          await tx.approvalRequest.updateMany({
            where: { id: request.id, organizationId: ctx.organizationId },
            data: { currentStep: next.stepNo, version: { increment: 1 } },
          });
          await writeAudit(tx, ctx, {
            action: 'approval.step_approved',
            entityType: 'approval_request',
            entityId: request.id,
            entityLabel: request.entityLabel,
            after: { step: step.stepNo, approver: step.approverLabel, next: next.approverLabel },
          });
        } else {
          await finish(tx, ctx, request, 'APPROVED', now);
          await handler.onApproved(tx, ctx, request.entityId);
          await writeAudit(tx, ctx, {
            action: 'approval.approved',
            entityType: 'approval_request',
            entityId: request.id,
            entityLabel: request.entityLabel,
            after: { step: step.stepNo, approver: step.approverLabel },
          });
        }
        const after = await findRequest(tx, ctx.organizationId, request.id);
        if (!after) throw notFound();
        return toRequestDto(ctx, grants, after);
      });
    },
  };
}

async function finish(
  tx: TenantTx,
  ctx: TenantContext,
  request: RequestRow,
  status: 'APPROVED' | 'REJECTED',
  now: Date,
) {
  await tx.approvalRequest.updateMany({
    where: { id: request.id, organizationId: ctx.organizationId },
    data: { status, currentStep: null, decidedAt: now, version: { increment: 1 } },
  });
}

export type ApprovalsService = ReturnType<typeof createApprovalsService>;
