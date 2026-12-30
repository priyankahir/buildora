import type { Request } from 'express';
import { ErrorCode, type MyOrganizationDto, type OrganizationContextDto } from '@buildora/shared';
import { withUserContext } from '../../database/tenant.js';
import { AppError } from '../../shared/errors/app-error.js';
import {
  verifyOrganizationAccess,
  type OrganizationAccessDeps,
} from '../authz/organization-access.js';
import type { AuthenticatedUser } from '../../types/context.js';
import { toImpersonationDto } from '../impersonation/impersonation-context.js';
import type { OrganizationsService } from '../organizations/organizations.service.js';

export function createMeService(
  deps: OrganizationAccessDeps & { organizations: OrganizationsService },
) {
  const { prisma, organizations } = deps;

  return {
    /** Workspaces the user can open: ACTIVE memberships in non-closed organizations. */
    async listOrganizations(userId: string): Promise<MyOrganizationDto[]> {
      const rows = await withUserContext(prisma, userId, (tx) =>
        tx.organizationMember.findMany({
          where: { userId, status: 'ACTIVE', organization: { status: { not: 'CLOSED' } } },
          select: {
            id: true,
            organization: {
              select: { id: true, name: true, slug: true, status: true, isSample: true },
            },
          },
          orderBy: { organization: { name: 'asc' } },
          take: 200,
        }),
      );
      return rows.map((r) => ({
        id: r.organization.id,
        name: r.organization.name,
        slug: r.organization.slug,
        status: r.organization.status,
        isSample: r.organization.isSample,
        memberId: r.id,
      }));
    },

    /** Everything the UI needs to open a workspace. Verifies membership first. */
    async getOrganizationContext(
      req: Request,
      auth: AuthenticatedUser,
      organizationId: string,
    ): Promise<OrganizationContextDto> {
      const tenant = await verifyOrganizationAccess(deps, req, organizationId, auth);
      const { organization, settings } = await organizations.getCurrent(tenant);
      return {
        organization,
        settings,
        memberId: tenant.memberId,
        roles: [...tenant.roles],
        permissions: [...tenant.permissions].sort(),
        projectPermissions: Object.fromEntries(
          [...tenant.projectPermissions].map(([projectId, keys]) => [projectId, [...keys].sort()]),
        ),
        impersonation: tenant.impersonation ? toImpersonationDto(tenant.impersonation) : null,
      };
    },

    /** Remember the last workspace (a UI preference — never used for authorization). */
    async setLastOrganization(userId: string, organizationId: string): Promise<void> {
      await withUserContext(prisma, userId, async (tx) => {
        const member = await tx.organizationMember.findFirst({
          where: { userId, organizationId, status: 'ACTIVE' },
          select: { id: true },
        });
        if (!member)
          throw new AppError(ErrorCode.ORGANIZATION_NOT_FOUND, 'Organization not found.');
        await tx.user.update({
          where: { id: userId },
          data: { lastOrganizationId: organizationId },
        });
      });
    },
  };
}

export type MeService = ReturnType<typeof createMeService>;
