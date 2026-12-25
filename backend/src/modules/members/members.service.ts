import type { CursorPageMeta, MemberDto } from '@buildora/shared';
import type { PrismaClient } from '../../database/prisma.js';
import { withTenant, type TenantScope } from '../../database/tenant.js';
import { toCursorPage, type CursorQuery } from '../../shared/pagination.js';
import { listMembers } from './members.repository.js';

export function createMembersService(prisma: PrismaClient) {
  return {
    async list(
      scope: TenantScope,
      query: CursorQuery,
    ): Promise<{ items: MemberDto[]; meta: CursorPageMeta }> {
      const rows = await withTenant(prisma, scope, (tx) =>
        listMembers(tx, scope.organizationId, query),
      );
      const page = toCursorPage(rows, query);
      return {
        meta: page.meta,
        items: page.items.map((m) => ({
          id: m.id,
          userId: m.userId,
          fullName: m.user.fullName,
          email: m.user.email,
          status: m.status,
          roles: m.roles.map((r) => r.role.name).sort(),
          joinedAt: m.joinedAt?.toISOString() ?? null,
        })),
      };
    },
  };
}

export type MembersService = ReturnType<typeof createMembersService>;
