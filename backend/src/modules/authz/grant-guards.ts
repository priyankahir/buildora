import { ErrorCode, isPermissionKey } from '@buildora/shared';
import type { TenantTx } from '../../database/tenant.js';
import { AppError } from '../../shared/errors/app-error.js';
import type { TenantContext } from '../../types/context.js';

/**
 * Privilege-escalation guards (docs/SECURITY.md §3, tests PE-01…PE-04).
 * Every role grant — by invitation or by editing a member — passes through here.
 */

export async function isOwner(
  tx: TenantTx,
  organizationId: string,
  memberId: string,
): Promise<boolean> {
  const count = await tx.memberRole.count({
    where: { organizationId, memberId, projectId: null, role: { systemKey: 'ORG_OWNER' } },
  });
  return count > 0;
}

export interface GrantableRole {
  id: string;
  name: string;
  systemKey: string | null;
}

/**
 * The actor may grant these roles only if (a) they all belong to the organization,
 * (b) the actor already holds every permission inside them, and (c) the Owner role
 * is granted only by an Owner.
 */
export async function assertCanGrantRoles(
  tx: TenantTx,
  actor: TenantContext,
  roleIds: readonly string[],
): Promise<GrantableRole[]> {
  const unique = [...new Set(roleIds)];
  const roles = await tx.role.findMany({
    where: { organizationId: actor.organizationId, id: { in: unique } },
    select: {
      id: true,
      name: true,
      systemKey: true,
      permissions: { select: { permissionKey: true } },
    },
  });
  if (roles.length !== unique.length) {
    throw new AppError(ErrorCode.VALIDATION_FAILED, 'Some fields are invalid.', {
      details: [{ field: 'roleIds', message: 'One or more roles do not exist' }],
    });
  }
  if (
    roles.some((r) => r.systemKey === 'ORG_OWNER') &&
    !(await isOwner(tx, actor.organizationId, actor.memberId))
  ) {
    throw new AppError(ErrorCode.FORBIDDEN, 'Only an Organization Owner can grant the Owner role.');
  }
  const missing = roles
    .flatMap((r) => r.permissions.map((p) => p.permissionKey))
    .filter((key) => isPermissionKey(key) && !actor.permissions.has(key));
  if (missing.length > 0) {
    throw new AppError(
      ErrorCode.FORBIDDEN,
      'You cannot grant permissions you do not have yourself.',
    );
  }
  return roles.map(({ id, name, systemKey }) => ({ id, name, systemKey }));
}

/**
 * Serialise membership changes within one organization (row lock on the
 * organization), so two admins cannot remove the last two owners at the same time.
 */
export async function lockOrganization(tx: TenantTx, organizationId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM organizations WHERE id = ${organizationId}::uuid FOR UPDATE`;
}

/** Fails if, after the change, the organization would have no ACTIVE Owner. */
export async function assertAnotherActiveOwner(
  tx: TenantTx,
  organizationId: string,
  excludingMemberId: string,
): Promise<void> {
  const others = await tx.memberRole.count({
    where: {
      organizationId,
      memberId: { not: excludingMemberId },
      projectId: null,
      role: { systemKey: 'ORG_OWNER' },
      member: { status: 'ACTIVE' },
    },
  });
  if (others === 0) {
    throw new AppError(
      ErrorCode.CONFLICT,
      'An organization must always have at least one active Owner.',
    );
  }
}

/** Plan member limit: active members + pending invitations must stay within the plan. */
export async function assertMemberCapacity(
  tx: TenantTx,
  organizationId: string,
  options: { includePendingInvitations: boolean },
): Promise<void> {
  const subscription = await tx.organizationSubscription.findFirst({
    where: { organizationId },
    select: { plan: { select: { maxMembers: true, name: true } } },
  });
  const max = subscription ? subscription.plan.maxMembers : null;
  if (max === null) return;
  // One transaction = one connection: queries run one after another (never Promise.all).
  const active = await tx.organizationMember.count({ where: { organizationId, status: 'ACTIVE' } });
  const pending = options.includePendingInvitations
    ? await tx.organizationInvitation.count({
        where: {
          organizationId,
          acceptedAt: null,
          revokedAt: null,
          expiresAt: { gt: new Date() },
        },
      })
    : 0;
  if (active + pending >= max) {
    throw new AppError(
      ErrorCode.PLAN_LIMIT_REACHED,
      `Your ${subscription?.plan.name ?? ''} plan allows ${max} members. Upgrade to add more.`,
    );
  }
}
