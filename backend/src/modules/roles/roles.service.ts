import {
  ALL_PERMISSION_KEYS,
  ErrorCode,
  PERMISSIONS,
  isPermissionKey,
  type PermissionKey,
  type RoleDto,
  type RoleInput,
} from '@buildora/shared';
import { isUniqueViolation } from '../../database/errors.js';
import type { PrismaClient } from '../../database/prisma.js';
import { withTenant, type TenantScope, type TenantTx } from '../../database/tenant.js';
import { AppError, NotFoundError } from '../../shared/errors/app-error.js';
import { uuidv7 } from '../../shared/ids.js';
import type { TenantContext } from '../../types/context.js';
import { diffFields, writeAudit } from '../audit/audit.writer.js';
import { isOwner, lockOrganization } from '../authz/grant-guards.js';

/** Generous cap to keep the role list usable (and the authz cache small). */
export const MAX_CUSTOM_ROLES = 50;

const roleSelect = {
  id: true,
  name: true,
  description: true,
  isSystem: true,
  systemKey: true,
  permissions: { select: { permissionKey: true } },
  _count: { select: { members: true } },
} as const;

type RoleRow = {
  id: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  systemKey: string | null;
  permissions: { permissionKey: string }[];
  _count: { members: number };
};

function toRoleDto(r: RoleRow): RoleDto {
  return {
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
  };
}

const uniquePermissions = (keys: readonly string[]): PermissionKey[] =>
  [...new Set(keys)].filter(isPermissionKey).sort();

/**
 * Escalation guard for role EDITING (docs/SECURITY.md §3, PE-03): you can only add
 * or remove permissions that you hold yourself.
 */
function assertActorHolds(actor: TenantContext, keys: readonly PermissionKey[]): void {
  const missing = keys.filter((k) => !actor.permissions.has(k));
  if (missing.length > 0) {
    throw new AppError(
      ErrorCode.FORBIDDEN,
      'You can only add or remove permissions that you have yourself.',
      { details: missing.slice(0, 20).map((k) => ({ field: 'permissions', message: k })) },
    );
  }
}

async function loadRole(tx: TenantTx, organizationId: string, roleId: string) {
  const role = await tx.role.findFirst({
    where: { id: roleId, organizationId },
    select: roleSelect,
  });
  if (!role) throw new NotFoundError('Role not found.');
  return role;
}

function nameTaken(err: unknown): never {
  if (isUniqueViolation(err, 'name')) {
    throw new AppError(ErrorCode.CONFLICT, 'A role with this name already exists.', {
      details: [{ field: 'name', message: 'Already used by another role' }],
    });
  }
  throw err;
}

export function createRolesService(prisma: PrismaClient) {
  return {
    async list(scope: TenantScope): Promise<RoleDto[]> {
      const roles = await withTenant(prisma, scope, (tx) =>
        tx.role.findMany({
          where: { organizationId: scope.organizationId },
          select: roleSelect,
          orderBy: [{ isSystem: 'desc' }, { name: 'asc' }],
          take: 200,
        }),
      );
      return roles.map(toRoleDto);
    },

    async create(actor: TenantContext, input: RoleInput): Promise<RoleDto> {
      const permissions = uniquePermissions(input.permissions);
      assertActorHolds(actor, permissions);
      try {
        return await withTenant(prisma, actor, async (tx) => {
          const custom = await tx.role.count({
            where: { organizationId: actor.organizationId, isSystem: false },
          });
          if (custom >= MAX_CUSTOM_ROLES) {
            throw new AppError(
              ErrorCode.PLAN_LIMIT_REACHED,
              `An organization can have at most ${MAX_CUSTOM_ROLES} custom roles.`,
            );
          }
          const id = uuidv7();
          await tx.role.create({
            data: {
              id,
              organizationId: actor.organizationId,
              name: input.name,
              description: input.description ?? null,
              isSystem: false,
            },
            select: { id: true },
          });
          if (permissions.length > 0) {
            await tx.rolePermission.createMany({
              data: permissions.map((permissionKey) => ({
                organizationId: actor.organizationId,
                roleId: id,
                permissionKey,
              })),
            });
          }
          await writeAudit(tx, actor, {
            action: 'role.created',
            entityType: 'role',
            entityId: id,
            entityLabel: input.name,
            after: { name: input.name, description: input.description ?? null, permissions },
          });
          return toRoleDto(await loadRole(tx, actor.organizationId, id));
        });
      } catch (err) {
        return nameTaken(err);
      }
    },

    /**
     * Replace a role's definition. Permission changes apply to every member holding
     * the role on their next request (database trigger bumps their authz version).
     */
    async update(actor: TenantContext, roleId: string, input: RoleInput): Promise<RoleDto> {
      const wanted = uniquePermissions(input.permissions);
      try {
        return await withTenant(prisma, actor, async (tx) => {
          await lockOrganization(tx, actor.organizationId);
          const role = await loadRole(tx, actor.organizationId, roleId);
          if (role.systemKey === 'ORG_OWNER') {
            throw new AppError(
              ErrorCode.FORBIDDEN,
              'The Organization Owner role always has every permission and cannot be edited.',
            );
          }
          if (
            role.isSystem &&
            (input.name !== role.name || (input.description ?? null) !== role.description)
          ) {
            throw new AppError(ErrorCode.VALIDATION_FAILED, 'Some fields are invalid.', {
              details: [
                { field: 'name', message: 'Built-in roles keep their name and description' },
              ],
            });
          }
          const holdsRole = await tx.memberRole.count({
            where: { organizationId: actor.organizationId, memberId: actor.memberId, roleId },
          });
          if (holdsRole > 0 && !(await isOwner(tx, actor.organizationId, actor.memberId))) {
            throw new AppError(
              ErrorCode.FORBIDDEN,
              'You cannot edit a role you hold yourself. Ask an Owner.',
            );
          }

          const current = role.permissions.map((p) => p.permissionKey).filter(isPermissionKey);
          const currentSet = new Set(current);
          const wantedSet = new Set(wanted);
          const added = wanted.filter((k) => !currentSet.has(k));
          const removed = current.filter((k) => !wantedSet.has(k)).sort();
          assertActorHolds(actor, [...added, ...removed]);

          await tx.role.update({
            where: { id: role.id },
            data: { name: input.name, description: input.description ?? null },
            select: { id: true },
          });
          if (removed.length > 0) {
            await tx.rolePermission.deleteMany({
              where: {
                organizationId: actor.organizationId,
                roleId: role.id,
                permissionKey: { in: removed },
              },
            });
          }
          if (added.length > 0) {
            await tx.rolePermission.createMany({
              data: added.map((permissionKey) => ({
                organizationId: actor.organizationId,
                roleId: role.id,
                permissionKey,
              })),
            });
          }

          const profile = diffFields(
            { name: role.name, description: role.description },
            { name: input.name, description: input.description ?? null },
          );
          if (profile || added.length > 0 || removed.length > 0) {
            await writeAudit(tx, actor, {
              action: 'role.updated',
              entityType: 'role',
              entityId: role.id,
              entityLabel: input.name,
              before: {
                ...profile?.before,
                ...(removed.length ? { permissionsRemoved: removed } : {}),
              },
              after: { ...profile?.after, ...(added.length ? { permissionsAdded: added } : {}) },
            });
          }
          return toRoleDto(await loadRole(tx, actor.organizationId, role.id));
        });
      } catch (err) {
        return nameTaken(err);
      }
    },

    /** Only custom roles that nobody holds can be deleted. */
    async remove(actor: TenantContext, roleId: string): Promise<void> {
      await withTenant(prisma, actor, async (tx) => {
        await lockOrganization(tx, actor.organizationId);
        const role = await loadRole(tx, actor.organizationId, roleId);
        if (role.isSystem) {
          throw new AppError(ErrorCode.FORBIDDEN, 'Built-in roles cannot be deleted.');
        }
        if (role._count.members > 0) {
          throw new AppError(
            ErrorCode.CONFLICT,
            `This role is assigned to ${role._count.members} member(s). Change their roles first.`,
          );
        }
        assertActorHolds(
          actor,
          role.permissions.map((p) => p.permissionKey).filter(isPermissionKey),
        );
        // Approval rules and approval history name roles (FK RESTRICT): say so, not a 500.
        const ruleSteps = await tx.approvalRuleStep.count({
          where: { organizationId: actor.organizationId, roleId: role.id },
        });
        const requestSteps = await tx.approvalRequestStep.count({
          where: { organizationId: actor.organizationId, roleId: role.id },
        });
        if (ruleSteps > 0 || requestSteps > 0) {
          throw new AppError(
            ErrorCode.CONFLICT,
            ruleSteps > 0
              ? 'This role is a step in an approval rule (active or archived), so it cannot be deleted.'
              : 'This role appears in the approval history, so it cannot be deleted.',
          );
        }
        // role_permissions rows go with the role (ON DELETE CASCADE).
        await tx.role.delete({ where: { id: role.id }, select: { id: true } });
        await writeAudit(tx, actor, {
          action: 'role.deleted',
          entityType: 'role',
          entityId: role.id,
          entityLabel: role.name,
          before: {
            name: role.name,
            permissions: role.permissions.map((p) => p.permissionKey).sort(),
          },
        });
      });
    },

    /** The global permission catalogue (same for every organization). */
    catalogue() {
      return ALL_PERMISSION_KEYS.map((key) => ({ key, ...PERMISSIONS[key] }));
    },
  };
}

export type RolesService = ReturnType<typeof createRolesService>;
