import type { ApprovalEntityType } from '@buildora/shared';
import type { Prisma } from '../../database/prisma.js';
import type { TenantTx } from '../../database/tenant.js';
import { memberRefSelect } from '../customers/customers.repository.js';

/** Approvals engine queries (Phase 7.3); always inside the caller's `withTenant` transaction. */

export const ruleSelect = {
  id: true,
  name: true,
  entityType: true,
  minAmount: true,
  projectId: true,
  archivedAt: true,
  version: true,
  createdAt: true,
  project: { select: { id: true, name: true } },
  steps: {
    select: { stepNo: true, role: { select: { id: true, name: true } } },
    orderBy: { stepNo: 'asc' },
  },
} as const satisfies Prisma.ApprovalRuleSelect;
export type RuleRow = Prisma.ApprovalRuleGetPayload<{ select: typeof ruleSelect }>;

export const requestSelect = {
  id: true,
  entityType: true,
  entityId: true,
  entityLabel: true,
  amount: true,
  projectId: true,
  ruleName: true,
  status: true,
  currentStep: true,
  requestedByMemberId: true,
  decidedAt: true,
  version: true,
  createdAt: true,
  project: { select: { id: true, name: true } },
  requestedBy: { select: memberRefSelect },
  steps: {
    select: {
      id: true,
      stepNo: true,
      roleId: true,
      permissionKey: true,
      approverLabel: true,
      status: true,
      actedByMemberId: true,
      actedAt: true,
      comment: true,
      actedBy: { select: memberRefSelect },
    },
    orderBy: { stepNo: 'asc' },
  },
} as const satisfies Prisma.ApprovalRequestSelect;
export type RequestRow = Prisma.ApprovalRequestGetPayload<{ select: typeof requestSelect }>;

export function findRule(tx: TenantTx, organizationId: string, ruleId: string) {
  return tx.approvalRule.findFirst({ where: { id: ruleId, organizationId }, select: ruleSelect });
}

export function listRules(
  tx: TenantTx,
  organizationId: string,
  filter: { entityType?: ApprovalEntityType | undefined; includeArchived: boolean },
) {
  return tx.approvalRule.findMany({
    where: {
      organizationId,
      ...(filter.entityType ? { entityType: filter.entityType } : {}),
      ...(filter.includeArchived ? {} : { archivedAt: null }),
    },
    select: ruleSelect,
    orderBy: [
      { entityType: 'asc' },
      { projectId: { sort: 'asc', nulls: 'first' } },
      { minAmount: 'asc' },
    ],
  });
}

/**
 * The rule for a document: active rules of its type for its project or for all projects,
 * at most its amount; a project rule wins over an all-projects rule, then the highest amount.
 */
export async function matchRule(
  tx: TenantTx,
  organizationId: string,
  entityType: ApprovalEntityType,
  amount: Prisma.Decimal,
  projectId: string | null,
) {
  const candidates = await tx.approvalRule.findMany({
    where: {
      organizationId,
      entityType,
      archivedAt: null,
      minAmount: { lte: amount },
      OR: projectId ? [{ projectId }, { projectId: null }] : [{ projectId: null }],
    },
    select: ruleSelect,
  });
  return (
    candidates.sort((a, b) => {
      const scope = Number(b.projectId !== null) - Number(a.projectId !== null);
      return scope !== 0 ? scope : b.minAmount.comparedTo(a.minAmount);
    })[0] ?? null
  );
}

export function findRequest(tx: TenantTx, organizationId: string, requestId: string) {
  return tx.approvalRequest.findFirst({
    where: { id: requestId, organizationId },
    select: requestSelect,
  });
}

/** The latest request of a document (open or decided). */
export function latestRequestFor(
  tx: TenantTx,
  organizationId: string,
  entityType: ApprovalEntityType,
  entityId: string,
) {
  return tx.approvalRequest.findFirst({
    where: { organizationId, entityType, entityId },
    select: requestSelect,
    orderBy: { createdAt: 'desc' },
  });
}

export async function lockRequestRow(tx: TenantTx, organizationId: string, requestId: string) {
  await tx.$queryRaw`SELECT id FROM approval_requests
                      WHERE organization_id = ${organizationId}::uuid AND id = ${requestId}::uuid
                      FOR UPDATE`;
}

/** The member's role grants (organization-wide when projectId is null). */
export function memberRoleGrants(tx: TenantTx, organizationId: string, memberId: string) {
  return tx.memberRole.findMany({
    where: { organizationId, memberId },
    select: { roleId: true, projectId: true },
  });
}

export function listRequests(
  tx: TenantTx,
  organizationId: string,
  where: Prisma.ApprovalRequestWhereInput,
  page: { cursor?: string | undefined; take: number },
) {
  return tx.approvalRequest.findMany({
    where: {
      AND: [{ organizationId }, where, ...(page.cursor ? [{ id: { lt: page.cursor } }] : [])],
    },
    select: requestSelect,
    orderBy: { id: 'desc' },
    take: page.take,
  });
}
