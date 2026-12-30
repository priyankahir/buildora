import {
  APPROVAL_DEFAULT_PERMISSION,
  ErrorCode,
  PERMISSIONS,
  type ApprovalEntityType,
  type ApprovalRequestDto,
} from '@buildora/shared';
import { Prisma } from '../../database/prisma.js';
import type { TenantTx } from '../../database/tenant.js';
import { AppError } from '../../shared/errors/app-error.js';
import { uuidv7 } from '../../shared/ids.js';
import type { TenantContext } from '../../types/context.js';
import { writeAudit } from '../audit/audit.writer.js';
import { hasProjectPermission } from '../authz/project-access.js';
import { toMemberRef } from '../customers/customers.mapper.js';
import {
  latestRequestFor,
  lockRequestRow,
  matchRule,
  memberRoleGrants,
  type RequestRow,
} from './approvals.repository.js';

/**
 * The approvals engine (Phase 7.3), used by the modules whose documents need approval:
 *
 * - `openApproval` when a document is sent for approval: picks the rule, copies its steps
 *   into the request (rule edits never change an open request), audits.
 * - `cancelApproval` when the requester withdraws the document.
 * - `approvalFor` to show the request (with `canAct` for the caller) on the document.
 *
 * Decisions go through `approvals.service.ts`, which calls the module's handler when the
 * last step approves or any step rejects. Lock order: approval request first, then the
 * document (both here and in the modules' withdraw).
 */

export type RoleGrant = { roleId: string; projectId: string | null };

/** "Anyone who may approve stock adjustments" (the default step without a rule). */
export function defaultApproverLabel(entityType: ApprovalEntityType): string {
  const description = PERMISSIONS[APPROVAL_DEFAULT_PERMISSION[entityType]].description;
  return `Anyone who may ${description.charAt(0).toLowerCase()}${description.slice(1)}`;
}

/** May this member decide this step (ignoring whose turn it is)? */
export function holdsStep(
  ctx: TenantContext,
  grants: readonly RoleGrant[],
  request: Pick<RequestRow, 'projectId'>,
  step: Pick<RequestRow['steps'][number], 'roleId' | 'permissionKey'>,
): boolean {
  if (step.roleId) {
    return grants.some(
      (g) =>
        g.roleId === step.roleId && (g.projectId === null || g.projectId === request.projectId),
    );
  }
  const key = step.permissionKey as keyof typeof PERMISSIONS;
  return request.projectId
    ? hasProjectPermission(ctx, request.projectId, key)
    : ctx.permissions.has(key);
}

/**
 * Why the member may not decide the current step, or null when they may. The same rules
 * hold in the database (requester, one step per person).
 */
export function whyCannotAct(
  ctx: TenantContext,
  grants: readonly RoleGrant[],
  request: RequestRow,
): string | null {
  if (request.status !== 'PENDING') return 'This request has already been decided.';
  const step = request.steps.find((s) => s.stepNo === request.currentStep);
  if (!step) return 'This request has no step waiting.';
  if (request.requestedByMemberId === ctx.memberId) {
    return 'You requested this, so someone else must approve or reject it.';
  }
  if (request.steps.some((s) => s.actedByMemberId === ctx.memberId)) {
    return 'You already approved a step of this request; the next step needs someone else.';
  }
  const canActAtAll = request.projectId
    ? hasProjectPermission(ctx, request.projectId, 'approval.act')
    : ctx.permissions.has('approval.act');
  if (!canActAtAll || !holdsStep(ctx, grants, request, step)) {
    return `This step is for: ${step.approverLabel}.`;
  }
  return null;
}

/** Requester, past approvers, possible approvers and settings managers see a request. */
export function canSeeRequest(
  ctx: TenantContext,
  grants: readonly RoleGrant[],
  request: RequestRow,
): boolean {
  return (
    request.requestedByMemberId === ctx.memberId ||
    request.steps.some((s) => s.actedByMemberId === ctx.memberId) ||
    request.steps.some((s) => holdsStep(ctx, grants, request, s)) ||
    ctx.permissions.has('org.settings.manage')
  );
}

export function toRequestDto(
  ctx: TenantContext,
  grants: readonly RoleGrant[],
  row: RequestRow,
): ApprovalRequestDto {
  return {
    id: row.id,
    entityType: row.entityType,
    entityId: row.entityId,
    entityLabel: row.entityLabel,
    amount: row.amount.toFixed(2),
    project: row.project,
    status: row.status,
    ruleName: row.ruleName,
    currentStep: row.currentStep,
    steps: row.steps.map((s) => ({
      stepNo: s.stepNo,
      approverLabel: s.approverLabel,
      status: s.status,
      actedBy: s.actedBy ? toMemberRef(s.actedBy) : null,
      actedAt: s.actedAt?.toISOString() ?? null,
      comment: s.comment,
    })),
    requestedBy: toMemberRef(row.requestedBy),
    createdAt: row.createdAt.toISOString(),
    decidedAt: row.decidedAt?.toISOString() ?? null,
    canAct: whyCannotAct(ctx, grants, row) === null,
    version: row.version,
  };
}

export function loadGrants(tx: TenantTx, ctx: TenantContext): Promise<RoleGrant[]> {
  return memberRoleGrants(tx, ctx.organizationId, ctx.memberId);
}

export interface OpenApprovalInput {
  entityType: ApprovalEntityType;
  entityId: string;
  entityLabel: string;
  amount: Prisma.Decimal;
  projectId: string | null;
}

/** Open an approval request for a document (inside the document's transaction). */
export async function openApproval(
  tx: TenantTx,
  ctx: TenantContext,
  input: OpenApprovalInput,
): Promise<string> {
  const amount = input.amount.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  const rule = await matchRule(tx, ctx.organizationId, input.entityType, amount, input.projectId);
  const id = uuidv7();
  await tx.approvalRequest.create({
    data: {
      id,
      organizationId: ctx.organizationId,
      entityType: input.entityType,
      entityId: input.entityId,
      entityLabel: input.entityLabel,
      amount,
      projectId: input.projectId,
      ruleId: rule?.id ?? null,
      ruleName: rule?.name ?? null,
      status: 'PENDING',
      currentStep: 1,
      requestedByMemberId: ctx.memberId,
    },
    select: { id: true },
  });
  const steps = rule
    ? rule.steps.map((s) => ({
        roleId: s.role.id,
        permissionKey: null,
        approverLabel: s.role.name,
      }))
    : [
        {
          roleId: null,
          permissionKey: APPROVAL_DEFAULT_PERMISSION[input.entityType],
          approverLabel: defaultApproverLabel(input.entityType),
        },
      ];
  await tx.approvalRequestStep.createMany({
    data: steps.map((s, i) => ({
      id: uuidv7(),
      organizationId: ctx.organizationId,
      requestId: id,
      stepNo: i + 1,
      ...s,
      status: i === 0 ? ('PENDING' as const) : ('WAITING' as const),
    })),
  });
  await writeAudit(tx, ctx, {
    action: 'approval.requested',
    entityType: 'approval_request',
    entityId: id,
    entityLabel: input.entityLabel,
    after: {
      documentType: input.entityType,
      amount: amount.toFixed(2),
      rule: rule?.name ?? null,
      steps: steps.map((s) => s.approverLabel),
    },
  });
  return id;
}

/**
 * Withdraw the open request of a document (the requester withdraws the document). Locks
 * the request: call it BEFORE locking the document.
 */
export async function cancelApproval(
  tx: TenantTx,
  ctx: TenantContext,
  entityType: ApprovalEntityType,
  entityId: string,
): Promise<void> {
  const open = await tx.approvalRequest.findFirst({
    where: { organizationId: ctx.organizationId, entityType, entityId, status: 'PENDING' },
    select: { id: true, entityLabel: true },
  });
  if (!open) return;
  await lockRequestRow(tx, ctx.organizationId, open.id);
  const updated = await tx.approvalRequest.updateMany({
    where: { id: open.id, organizationId: ctx.organizationId, status: 'PENDING' },
    data: {
      status: 'CANCELLED',
      currentStep: null,
      decidedAt: new Date(),
      version: { increment: 1 },
    },
  });
  if (updated.count === 0) {
    throw new AppError(ErrorCode.VERSION_CONFLICT, 'This request was decided in the meantime.');
  }
  await tx.approvalRequestStep.updateMany({
    where: {
      organizationId: ctx.organizationId,
      requestId: open.id,
      status: { in: ['PENDING', 'WAITING'] },
    },
    data: { status: 'CANCELLED' },
  });
  await writeAudit(tx, ctx, {
    action: 'approval.cancelled',
    entityType: 'approval_request',
    entityId: open.id,
    entityLabel: open.entityLabel,
  });
}

/** The latest approval request of a document, as the caller sees it (null if none). */
export async function approvalFor(
  tx: TenantTx,
  ctx: TenantContext,
  entityType: ApprovalEntityType,
  entityId: string,
): Promise<ApprovalRequestDto | null> {
  const row = await latestRequestFor(tx, ctx.organizationId, entityType, entityId);
  if (!row) return null;
  return toRequestDto(ctx, await loadGrants(tx, ctx), row);
}
