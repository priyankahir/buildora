import {
  ErrorCode,
  type CursorPageMeta,
  type MemberDto,
  type ProjectGrantDto,
} from '@buildora/shared';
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

type GrantRow = {
  projectId: string | null;
  project: { name: string } | null;
  role: { id: string; name: string };
};

/** Project-scoped grants grouped per project, for the members list. */
function groupProjectGrants(rows: GrantRow[]): ProjectGrantDto[] {
  const map = new Map<string, ProjectGrantDto>();
  for (const r of rows) {
    if (r.projectId === null) continue;
    const entry = map.get(r.projectId) ?? {
      projectId: r.projectId,
      projectName: r.project?.name ?? '',
      roleIds: [],
      roles: [],
    };
    entry.roleIds.push(r.role.id);
    entry.roles.push(r.role.name);
    map.set(r.projectId, entry);
  }
  return [...map.values()].sort((a, b) => a.projectName.localeCompare(b.projectName));
}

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
      roles: { where: { projectId: null }, select: { role: { select: { name: true } } } },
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
          roles: m.roles
            .filter((r) => r.projectId === null)
            .map((r) => r.role.name)
            .sort(),
          roleIds: m.roles.filter((r) => r.projectId === null).map((r) => r.role.id),
          projectGrants: groupProjectGrants(m.roles),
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
        // Organization-wide grants only; project-scoped grants are left untouched.
        await tx.memberRole.deleteMany({
          where: {
            organizationId: actor.organizationId,
            memberId: target.id,
            projectId: null,
            roleId: { notIn: wanted },
          },
        });
        const existing = new Set(
          (
            await tx.memberRole.findMany({
              where: { organizationId: actor.organizationId, memberId: target.id, projectId: null },
              select: { roleId: true },
            })
          ).map((r) => r.roleId),
        );
        await tx.memberRole.createMany({
          data: wanted
            .filter((roleId) => !existing.has(roleId))
            .map((roleId) => ({
              organizationId: actor.organizationId,
              memberId: target.id,
              roleId,
            })),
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

    /**
     * Replace the roles a member holds INSIDE one project (empty = no project access).
     * Same escalation guards as organization-wide roles; the Owner role is never
     * project-scoped.
     */
    async setProjectRoles(
      actor: TenantContext,
      memberId: string,
      projectId: string,
      roleIds: string[],
    ): Promise<void> {
      await withTenant(prisma, actor, async (tx) => {
        await lockOrganization(tx, actor.organizationId);
        const target = await loadTarget(tx, actor, memberId);
        const project = await tx.project.findFirst({
          where: { id: projectId, organizationId: actor.organizationId },
          select: { id: true, name: true, archivedAt: true },
        });
        if (!project) throw new NotFoundError('Project not found.');
        // Access to an archived project can still be REMOVED, never granted.
        if (project.archivedAt && roleIds.length > 0) {
          throw new AppError(
            ErrorCode.INVALID_STATE,
            'This project is archived. Access can be removed but not granted.',
          );
        }
        const roles = await assertCanGrantRoles(tx, actor, roleIds);
        if (roles.some((r) => r.systemKey === 'ORG_OWNER')) {
          throw new AppError(ErrorCode.VALIDATION_FAILED, 'Some fields are invalid.', {
            details: [
              { field: 'roleIds', message: 'The Owner role applies to the whole organization' },
            ],
          });
        }
        const before = await tx.memberRole.findMany({
          where: { organizationId: actor.organizationId, memberId: target.id, projectId },
          select: { role: { select: { name: true } } },
        });
        await tx.memberRole.deleteMany({
          where: { organizationId: actor.organizationId, memberId: target.id, projectId },
        });
        if (roles.length > 0) {
          await tx.memberRole.createMany({
            data: roles.map((r) => ({
              organizationId: actor.organizationId,
              memberId: target.id,
              roleId: r.id,
              projectId,
            })),
          });
        }
        const beforeNames = before.map((b) => b.role.name).sort();
        const afterNames = roles.map((r) => r.name).sort();
        if (JSON.stringify(beforeNames) !== JSON.stringify(afterNames)) {
          await writeAudit(tx, actor, {
            action: 'member.project_roles_changed',
            entityType: 'member',
            entityId: target.id,
            entityLabel: target.name,
            before: { project: project.name, roles: beforeNames },
            after: { project: project.name, roles: afterNames },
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
