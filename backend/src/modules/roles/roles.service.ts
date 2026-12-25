import { ALL_PERMISSION_KEYS, PERMISSIONS, isPermissionKey, type RoleDto } from '@buildora/shared';
import type { PrismaClient } from '../../database/prisma.js';
import { withTenant, type TenantScope } from '../../database/tenant.js';

export function createRolesService(prisma: PrismaClient) {
  return {
    async list(scope: TenantScope): Promise<RoleDto[]> {
      const roles = await withTenant(prisma, scope, (tx) =>
        tx.role.findMany({
          where: { organizationId: scope.organizationId },
          select: {
            id: true,
            name: true,
            description: true,
            isSystem: true,
            systemKey: true,
            permissions: { select: { permissionKey: true } },
            _count: { select: { members: true } },
          },
          orderBy: [{ isSystem: 'desc' }, { name: 'asc' }],
          take: 200,
        }),
      );
      return roles.map((r) => ({
        id: r.id,
        name: r.name,
        description: r.description,
        isSystem: r.isSystem,
        systemKey: r.systemKey,
        permissions: r.permissions
          .map((p) => p.permissionKey)
          .filter(isPermissionKey)
          .sort(),
        memberCount: r._count.members,
      }));
    },

    /** The global permission catalogue (same for every organization). */
    catalogue() {
      return ALL_PERMISSION_KEYS.map((key) => ({ key, ...PERMISSIONS[key] }));
    },
  };
}

export type RolesService = ReturnType<typeof createRolesService>;
