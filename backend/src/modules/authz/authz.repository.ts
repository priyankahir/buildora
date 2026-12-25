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

/** Role names and permission keys granted to a member (org-wide grants). */
export async function findMemberGrants(
  tx: TenantTx,
  organizationId: string,
  memberId: string,
): Promise<{ roles: string[]; permissionKeys: string[] }> {
  const grants = await tx.memberRole.findMany({
    where: { organizationId, memberId },
    select: { role: { select: { name: true, permissions: { select: { permissionKey: true } } } } },
  });
  return {
    roles: grants.map((g) => g.role.name).sort(),
    permissionKeys: grants.flatMap((g) => g.role.permissions.map((p) => p.permissionKey)),
  };
}
