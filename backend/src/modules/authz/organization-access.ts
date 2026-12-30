import type { Request } from 'express';
import { ErrorCode } from '@buildora/shared';
import type { PrismaClient } from '../../database/prisma.js';
import { withTenant } from '../../database/tenant.js';
import { AppError } from '../../shared/errors/app-error.js';
import { requestMeta } from '../../shared/request-meta.js';
import type { AuthenticatedUser, TenantContext } from '../../types/context.js';
import { applyImpersonation } from '../impersonation/impersonation-context.js';
import type { SecurityEventsService } from '../security-events/security-events.service.js';
import type { AuthzService } from './authz.service.js';

export interface OrganizationAccessDeps {
  prisma: PrismaClient;
  authz: AuthzService;
  securityEvents: SecurityEventsService;
}

/**
 * Verify that the caller may act in `organizationId` and build the tenant context.
 * Non-members get the same 404 as a non-existent organization (no existence leak),
 * and every refused attempt is written to the security log.
 */
export async function verifyOrganizationAccess(
  { prisma, authz, securityEvents }: OrganizationAccessDeps,
  req: Request,
  organizationId: string,
  auth: AuthenticatedUser,
): Promise<TenantContext> {
  const { userId } = auth;
  const meta = requestMeta(req);
  // The tenant context is set to the *requested* organization only inside this
  // short authorization transaction; nothing is returned unless membership is proven.
  const check = await withTenant(prisma, { organizationId, userId }, (tx) =>
    authz.checkMembership(tx, organizationId, userId),
  );

  if (check.outcome === 'not_member') {
    await securityEvents.record(meta, {
      type: 'CROSS_TENANT_ACCESS_ATTEMPT',
      organizationId,
      userId,
    });
    throw new AppError(ErrorCode.ORGANIZATION_NOT_FOUND, 'Organization not found.');
  }
  if (check.outcome === 'inactive_organization') {
    await securityEvents.record(meta, {
      type: 'INACTIVE_ORGANIZATION_ACCESS',
      organizationId,
      userId,
      metadata: { status: check.status },
    });
    throw new AppError(ErrorCode.ORGANIZATION_INACTIVE, 'This organization is not active.');
  }
  if (check.membership.requireMfa && !auth.mfaEnabled) {
    await securityEvents.record(meta, { type: 'MFA_REQUIRED_BLOCKED', organizationId, userId });
    throw new AppError(
      ErrorCode.MFA_REQUIRED,
      'This organization requires two-factor authentication. Turn it on to continue.',
    );
  }

  const context: TenantContext = {
    userId,
    organizationId,
    memberId: check.membership.memberId,
    memberName: check.membership.memberName,
    roles: check.grants.roles,
    permissions: check.grants.permissions,
    projectPermissions: check.grants.projectPermissions,
    requestId: meta.requestId ?? undefined,
    ip: meta.ip,
    userAgent: meta.userAgent,
  };
  // An owner viewing as a member gets that member's (read-only) context.
  return applyImpersonation({ prisma, authz }, context, auth);
}
