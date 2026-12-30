import type { ImpersonationDto } from '@buildora/shared';
import type { PrismaClient } from '../../database/prisma.js';
import { withTenant, type TenantTx } from '../../database/tenant.js';
import type { AuthenticatedUser, ImpersonationInfo, TenantContext } from '../../types/context.js';
import { writeAudit, writeSystemAudit, type AuditActor } from '../audit/audit.writer.js';
import type { AuthzService } from '../authz/authz.service.js';

export const IMPERSONATE_PERMISSION = 'org.member.impersonate' as const;

/** The open session row with what the context needs. */
export const openSessionSelect = {
  id: true,
  actorMemberId: true,
  targetMemberId: true,
  userSessionId: true,
  startedAt: true,
  expiresAt: true,
  actor: { select: { user: { select: { fullName: true } } } },
  target: { select: { userId: true, user: { select: { fullName: true } } } },
} as const;

type OpenSession = NonNullable<Awaited<ReturnType<typeof findOpenSession>>>;

export function findOpenSession(tx: TenantTx, organizationId: string, actorMemberId: string) {
  return tx.impersonationSession.findFirst({
    where: { organizationId, actorMemberId, endedAt: null },
    select: openSessionSelect,
  });
}

/** The owner's identity, for audit records written while (or after) viewing as someone. */
export function actorOf(ctx: TenantContext): AuditActor {
  return {
    organizationId: ctx.organizationId,
    memberId: ctx.impersonation?.actorMemberId ?? ctx.memberId,
    memberName: ctx.impersonation?.actorName ?? ctx.memberName,
    requestId: ctx.requestId,
    ip: ctx.ip,
    userAgent: ctx.userAgent,
  };
}

/**
 * Ends an open session once (the row guard forbids any other change). STOPPED and REPLACED
 * are the owner's doing; EXPIRED and MEMBER_UNAVAILABLE are noticed by the system.
 */
export async function endSession(
  tx: TenantTx,
  organizationId: string,
  session: OpenSession,
  reason: 'STOPPED' | 'EXPIRED' | 'REPLACED' | 'MEMBER_UNAVAILABLE',
  actor: AuditActor | null,
): Promise<void> {
  const ended = await tx.impersonationSession.updateMany({
    where: { id: session.id, endedAt: null },
    data: { endedAt: new Date(), endReason: reason },
  });
  if (ended.count === 0) return; // ended concurrently: already audited
  const entry = {
    action: 'member.impersonation_ended' as const,
    entityType: 'member' as const,
    entityId: session.targetMemberId,
    entityLabel: session.target.user.fullName,
    after: { reason, owner: session.actor.user.fullName },
  };
  if (actor) await writeAudit(tx, actor, entry);
  else await writeSystemAudit(tx, organizationId, entry);
}

export function toImpersonationDto(info: ImpersonationInfo): ImpersonationDto {
  return {
    id: info.id,
    actorMemberId: info.actorMemberId,
    actorName: info.actorName,
    targetMemberId: info.targetMemberId,
    targetName: info.targetName,
    startedAt: info.startedAt.toISOString(),
    expiresAt: info.expiresAt.toISOString(),
  };
}

/**
 * Called by verifyOrganizationAccess after the OWNER's membership is proven. When the owner
 * has an open "View as member" session in this organization, started from this same sign-in
 * session and not yet expired, the context becomes the target member's (read-only, see
 * resolveOrganization). Members without the permission skip this with no database work.
 *
 * Expired sessions, and sessions whose member is no longer active or has become an owner, are
 * ended here (lazily) and audited as the system.
 */
export async function applyImpersonation(
  deps: { prisma: PrismaClient; authz: AuthzService },
  actor: TenantContext,
  auth: AuthenticatedUser,
): Promise<TenantContext> {
  if (!actor.permissions.has(IMPERSONATE_PERMISSION)) return actor;
  const { organizationId } = actor;
  return withTenant(deps.prisma, { organizationId, userId: actor.userId }, async (tx) => {
    const open = await findOpenSession(tx, organizationId, actor.memberId);
    // Another device or sign-in of the same owner: not applied here (and not ended either).
    if (!open || open.userSessionId !== auth.sessionId) return actor;
    if (open.expiresAt.getTime() <= Date.now()) {
      await endSession(tx, organizationId, open, 'EXPIRED', null);
      return actor;
    }
    const check = await deps.authz.checkMembership(tx, organizationId, open.target.userId);
    if (check.outcome !== 'ok' || check.grants.permissions.has(IMPERSONATE_PERMISSION)) {
      await endSession(tx, organizationId, open, 'MEMBER_UNAVAILABLE', null);
      return actor;
    }
    return {
      ...actor,
      memberId: check.membership.memberId,
      memberName: check.membership.memberName,
      roles: check.grants.roles,
      permissions: check.grants.permissions,
      projectPermissions: check.grants.projectPermissions,
      impersonation: {
        id: open.id,
        actorMemberId: actor.memberId,
        actorName: actor.memberName,
        targetMemberId: open.targetMemberId,
        targetName: check.membership.memberName,
        startedAt: open.startedAt,
        expiresAt: open.expiresAt,
      },
    };
  });
}
