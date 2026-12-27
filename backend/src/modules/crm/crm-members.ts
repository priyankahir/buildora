import { isPermissionKey, type MemberRefDto, type PermissionKey } from '@buildora/shared';
import type { TenantTx } from '../../database/tenant.js';
import type { TenantContext } from '../../types/context.js';
import { invalidField } from './crm-common.js';
import { canViewLead, type LeadAccessRow } from './lead-access.js';

/** The permissions that decide whether someone can see a lead at all. */
const LEAD_VIEW_KEYS: PermissionKey[] = ['crm.lead.view_own', 'crm.lead.view_all'];

/** Role grants that count for a lead in `projectId`: organization-wide ones, plus that project's. */
const grantsFor = (projectId: string | null) =>
  projectId === null ? { projectId: null } : { OR: [{ projectId: null }, { projectId }] };

/**
 * Another member's lead-view grants, shaped like a tenant context so the SAME rules
 * (lead-access.ts `canViewLead`) decide whether they could see a lead.
 */
async function loadMemberAccess(
  tx: TenantTx,
  organizationId: string,
  memberId: string,
  projectId: string | null,
) {
  const member = await tx.organizationMember.findFirst({
    where: { id: memberId, organizationId },
    select: {
      id: true,
      status: true,
      user: { select: { fullName: true } },
      roles: {
        where: grantsFor(projectId),
        select: {
          projectId: true,
          role: {
            select: {
              permissions: {
                where: { permissionKey: { in: LEAD_VIEW_KEYS } },
                select: { permissionKey: true },
              },
            },
          },
        },
      },
    },
  });
  if (!member) return null;
  const permissions = new Set<PermissionKey>();
  const projectPermissions = new Map<string, Set<PermissionKey>>();
  for (const grant of member.roles) {
    const keys = grant.role.permissions.map((p) => p.permissionKey).filter(isPermissionKey);
    const target =
      grant.projectId === null
        ? permissions
        : (projectPermissions.get(grant.projectId) ?? new Set<PermissionKey>());
    for (const key of keys) target.add(key);
    if (grant.projectId !== null) projectPermissions.set(grant.projectId, target);
  }
  return {
    ref: { id: member.id, name: member.user.fullName } satisfies MemberRefDto,
    active: member.status === 'ACTIVE',
    access: { memberId: member.id, permissions, projectPermissions },
  };
}

/**
 * Someone a lead (or a follow-up on it) is handed to must be an ACTIVE member who can
 * see the lead — otherwise the work lands with a person who cannot open it.
 * Pass the lead as it will be AFTER the change (e.g. with the new assignee).
 */
export async function assertCanWorkOnLead(
  tx: TenantTx,
  ctx: TenantContext,
  memberId: string,
  lead: LeadAccessRow,
  field: string,
): Promise<MemberRefDto> {
  const member = await loadMemberAccess(tx, ctx.organizationId, memberId, lead.projectId);
  if (!member?.active) throw invalidField(field, 'Choose an active member of this organization');
  if (!canViewLead(member.access, lead)) {
    throw invalidField(
      field,
      lead.projectId === null
        ? 'This member has no CRM access to leads without a project'
        : 'This member has no CRM access to this project',
    );
  }
  return member.ref;
}

/**
 * Whether an ACTIVE member could see the lead (true / false), or null when they are
 * not an active member (suspended, removed, unknown).
 */
export async function memberCanSeeLead(
  tx: TenantTx,
  ctx: TenantContext,
  memberId: string,
  lead: LeadAccessRow,
): Promise<boolean | null> {
  const member = await loadMemberAccess(tx, ctx.organizationId, memberId, lead.projectId);
  if (!member?.active) return null;
  return canViewLead(member.access, lead);
}

/** An ACTIVE member of this organization (e.g. who conducts a site visit). */
export async function assertActiveMember(
  tx: TenantTx,
  ctx: TenantContext,
  memberId: string,
  field: string,
): Promise<MemberRefDto> {
  const member = await tx.organizationMember.findFirst({
    where: { id: memberId, organizationId: ctx.organizationId, status: 'ACTIVE' },
    select: { id: true, user: { select: { fullName: true } } },
  });
  if (!member) throw invalidField(field, 'Choose an active member of this organization');
  return { id: member.id, name: member.user.fullName };
}

/** Most members returned by the assignee picker. */
const MAX_ASSIGNABLE = 500;

/**
 * ACTIVE members who could own a lead in `projectId` (or a lead without a project):
 * they hold view_own or view_all organization-wide, or for that project.
 */
export async function listLeadOwners(
  tx: TenantTx,
  ctx: TenantContext,
  projectId: string | null,
): Promise<MemberRefDto[]> {
  const rows = await tx.organizationMember.findMany({
    where: {
      organizationId: ctx.organizationId,
      status: 'ACTIVE',
      roles: {
        some: {
          ...grantsFor(projectId),
          role: { permissions: { some: { permissionKey: { in: LEAD_VIEW_KEYS } } } },
        },
      },
    },
    select: { id: true, user: { select: { fullName: true } } },
    orderBy: [{ user: { fullName: 'asc' } }, { id: 'asc' }],
    take: MAX_ASSIGNABLE,
  });
  return rows.map((m) => ({ id: m.id, name: m.user.fullName }));
}
