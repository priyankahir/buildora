import type { PermissionKey } from '@buildora/shared';

/** Who is calling. Set by the `authenticate` middleware. */
export interface AuthenticatedUser {
  userId: string;
  /** Session id (Phase 4); null for non-session callers in tests. */
  sessionId: string | null;
  /** The user has a confirmed authenticator app (organizations may require it). */
  mfaEnabled: boolean;
}

/**
 * The verified organization context of a tenant request. Built ONLY by
 * `resolveOrganization` after checking an ACTIVE membership — never from raw input.
 */
export interface TenantContext {
  userId: string;
  organizationId: string;
  memberId: string;
  /** Display name of the member, recorded as the actor in the audit log. */
  memberName: string;
  roles: readonly string[];
  /** Organization-wide permissions. */
  permissions: ReadonlySet<PermissionKey>;
  /** Extra permissions that apply only inside one project (see modules/authz/project-access.ts). */
  projectPermissions: ReadonlyMap<string, ReadonlySet<PermissionKey>>;
  requestId: string | undefined;
  ip: string | null;
  userAgent: string | null;
}
