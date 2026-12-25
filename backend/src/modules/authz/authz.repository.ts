import type { TenantTx } from '../../database/tenant.js';

export interface MembershipRow {
  memberId: string;
  memberName: string;
  authzVersion: number;
  organizationStatus: 'ACTIVE' | 'SUSPENDED' | 'CLOSED';
  /** Organization setting: members must use two-factor authentication. */
  requireMfa: boolean;
}

/** ACTIVE membership of the user in the context organization, or null. */
export async function findActiveMembership(
  tx: TenantTx,
  organizationId: string,
  userId: string,
): Promise<MembershipRow | null> {
  const row = await tx.organizationMember.findFirst({
    where: { organizationId, userId, status: 'ACTIVE' },
    select: {
      id: true,
      authzVersion: true,
      user: { select: { fullName: true } },
      organization: { select: { status: true, settings: { select: { requireMfa: true } } } },
    },
  });
  if (!row) return null;
  return {
    memberId: row.id,
    memberName: row.user.fullName,
    authzVersion: row.authzVersion,
    organizationStatus: row.organization.status,
    requireMfa: row.organization.settings?.requireMfa ?? false,
  };
}

/**
 * A member's grants: organization-wide roles (project_id NULL) and roles that apply
 * only inside one project.
 */
export async function findMemberGrants(
  tx: TenantTx,
  organizationId: string,
  memberId: string,
): Promise<{
  roles: string[];
  permissionKeys: string[];
  projectGrants: { projectId: string; permissionKeys: string[] }[];
}> {
  const grants = await tx.memberRole.findMany({
    where: { organizationId, memberId },
    select: {
      projectId: true,
      role: { select: { name: true, permissions: { select: { permissionKey: true } } } },
    },
  });
  const orgWide = grants.filter((g) => g.projectId === null);
  const byProject = new Map<string, string[]>();
  for (const g of grants) {
    if (g.projectId === null) continue;
    byProject.set(g.projectId, [
      ...(byProject.get(g.projectId) ?? []),
      ...g.role.permissions.map((p) => p.permissionKey),
    ]);
  }
  return {
    roles: orgWide.map((g) => g.role.name).sort(),
    permissionKeys: orgWide.flatMap((g) => g.role.permissions.map((p) => p.permissionKey)),
    projectGrants: [...byProject].map(([projectId, permissionKeys]) => ({
      projectId,
      permissionKeys,
    })),
  };
}
