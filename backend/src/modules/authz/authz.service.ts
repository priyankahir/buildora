import { isPermissionKey, type PermissionKey } from '@buildora/shared';
import type { TenantTx } from '../../database/tenant.js';
import { findActiveMembership, findMemberGrants, type MembershipRow } from './authz.repository.js';
import { PermissionCache, type ResolvedGrants } from './permission-cache.js';

export type MembershipCheck =
  | { outcome: 'not_member' }
  | { outcome: 'inactive_organization'; status: 'SUSPENDED' | 'CLOSED' }
  | { outcome: 'ok'; membership: MembershipRow; grants: ResolvedGrants };

/** Effective permissions = union of the permissions of every granted role. */
export function toPermissionSet(keys: readonly string[]): ReadonlySet<PermissionKey> {
  // Unknown keys (e.g. removed from code but still in the DB) are ignored, never granted.
  return new Set(keys.filter(isPermissionKey));
}

export function createAuthzService(cache = new PermissionCache()) {
  return {
    /**
     * Verify that the user is an ACTIVE member of an ACTIVE organization and load
     * their grants. Must run inside withTenant() for that organization.
     */
    async checkMembership(
      tx: TenantTx,
      organizationId: string,
      userId: string,
    ): Promise<MembershipCheck> {
      const membership = await findActiveMembership(tx, organizationId, userId);
      if (!membership) return { outcome: 'not_member' };
      if (membership.organizationStatus !== 'ACTIVE') {
        return { outcome: 'inactive_organization', status: membership.organizationStatus };
      }

      let grants = cache.get(membership.memberId, membership.authzVersion);
      if (!grants) {
        const raw = await findMemberGrants(tx, organizationId, membership.memberId);
        grants = {
          roles: raw.roles,
          permissions: toPermissionSet(raw.permissionKeys),
          projectPermissions: new Map(
            raw.projectGrants.map((g) => [g.projectId, toPermissionSet(g.permissionKeys)]),
          ),
        };
        cache.set(membership.memberId, membership.authzVersion, grants);
      }
      return { outcome: 'ok', membership, grants };
    },
  };
}

export type AuthzService = ReturnType<typeof createAuthzService>;
