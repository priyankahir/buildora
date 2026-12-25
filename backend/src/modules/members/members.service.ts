import { ErrorCode, type CursorPageMeta, type MemberDto } from '@buildora/shared';
import type { PrismaClient } from '../../database/prisma.js';
import { withTenant, type TenantScope, type TenantTx } from '../../database/tenant.js';
import { AppError, NotFoundError } from '../../shared/errors/app-error.js';
import { toCursorPage, type CursorQuery } from '../../shared/pagination.js';
import type { TenantContext } from '../../types/context.js';
import {
  assertAnotherActiveOwner,
  assertCanGrantRoles,
  assertMemberCapacity,
  isOwner,
  lockOrganization,
} from '../authz/grant-guards.js';
import { writeAudit } from '../audit/audit.writer.js';
import { listMembers } from './members.repository.js';

/** Load the target member, refusing changes to yourself (no self-escalation or lock-out). */
async function loadTarget(tx: TenantTx, actor: TenantContext, memberId: string) {
  if (memberId === actor.memberId) {
    throw new AppError(ErrorCode.FORBIDDEN, 'You cannot change your own membership or roles.');
  }
  const target = await tx.organizationMember.findFirst({
    where: { id: memberId, organizationId: actor.organizationId, status: { not: 'REMOVED' } },
    select: {
      id: true,
      status: true,
      user: { select: { fullName: true } },
      roles: { select: { role: { select: { name: true } } } },
    },
  });
  if (!target) throw new NotFoundError('Member not found.');
  const targetIsOwner = await isOwner(tx, actor.organizationId, target.id);
  if (targetIsOwner && !(await isOwner(tx, actor.organizationId, actor.memberId))) {
    throw new AppError(ErrorCode.FORBIDDEN, 'Only an Organization Owner can change another Owner.');
  }
  return {
    id: target.id,
    status: target.status,
    name: target.user.fullName,
    roleNames: target.roles.map((r) => r.role.name).sort(),
    isOwner: targetIsOwner,
  };
}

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
          roleIds: m.roles.map((r) => r.role.id),
          joinedAt: m.joinedAt?.toISOString() ?? null,
        })),
      };
    },

    async setStatus(
      actor: TenantContext,
      memberId: string,
      status: 'ACTIVE' | 'SUSPENDED',
    ): Promise<void> {
      await withTenant(prisma, actor, async (tx) => {
        await lockOrganization(tx, actor.organizationId);
        const target = await loadTarget(tx, actor, memberId);
        if (target.status === status) return;
        if (status === 'SUSPENDED' && target.isOwner) {
          await assertAnotherActiveOwner(tx, actor.organizationId, target.id);
        }
        if (status === 'ACTIVE') {
          await assertMemberCapacity(tx, actor.organizationId, {
            includePendingInvitations: false,
          });
        }
        // The status trigger bumps authz_version → the change applies on the next request.
        await tx.organizationMember.update({
          where: { id: target.id },
          data: { status },
          select: { id: true },
        });
        await writeAudit(tx, actor, {
          action: 'member.status_changed',
          entityType: 'member',
          entityId: target.id,
          entityLabel: target.name,
          before: { status: target.status },
          after: { status },
        });
      });
    },

    async setRoles(actor: TenantContext, memberId: string, roleIds: string[]): Promise<void> {
      await withTenant(prisma, actor, async (tx) => {
        await lockOrganization(tx, actor.organizationId);
        const target = await loadTarget(tx, actor, memberId);
        const roles = await assertCanGrantRoles(tx, actor, roleIds);
        const keepsOwner = roles.some((r) => r.systemKey === 'ORG_OWNER');
        if (target.isOwner && !keepsOwner) {
          await assertAnotherActiveOwner(tx, actor.organizationId, target.id);
        }
        const wanted = roles.map((r) => r.id);
        await tx.memberRole.deleteMany({
          where: {
            organizationId: actor.organizationId,
            memberId: target.id,
            roleId: { notIn: wanted },
          },
        });
        await tx.memberRole.createMany({
          data: wanted.map((roleId) => ({
            organizationId: actor.organizationId,
            memberId: target.id,
            roleId,
          })),
          skipDuplicates: true,
        });
        const newNames = roles.map((r) => r.name).sort();
        if (JSON.stringify(newNames) !== JSON.stringify(target.roleNames)) {
          await writeAudit(tx, actor, {
            action: 'member.roles_changed',
            entityType: 'member',
            entityId: target.id,
            entityLabel: target.name,
            before: { roles: target.roleNames },
            after: { roles: newNames },
          });
        }
      });
    },

    /** Remove from the organization (history is kept; roles are dropped). */
    async remove(actor: TenantContext, memberId: string): Promise<void> {
      await withTenant(prisma, actor, async (tx) => {
        await lockOrganization(tx, actor.organizationId);
        const target = await loadTarget(tx, actor, memberId);
        if (target.isOwner) await assertAnotherActiveOwner(tx, actor.organizationId, target.id);
        await tx.memberRole.deleteMany({
          where: { organizationId: actor.organizationId, memberId: target.id },
        });
        await tx.organizationMember.update({
          where: { id: target.id },
          data: { status: 'REMOVED', removedAt: new Date() },
          select: { id: true },
        });
        await writeAudit(tx, actor, {
          action: 'member.removed',
          entityType: 'member',
          entityId: target.id,
          entityLabel: target.name,
          before: { status: target.status, roles: target.roleNames },
          after: { status: 'REMOVED' },
        });
      });
    },
  };
}

export type MembersService = ReturnType<typeof createMembersService>;
