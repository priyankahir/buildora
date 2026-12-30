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
  /**
   * Set while an owner views the workspace as another member (modules/impersonation).
   * memberId, memberName, roles and permissions above are then the TARGET member's;
   * userId stays the real (owner) user, so security logs name the person at the keyboard.
   * Every unsafe request is refused while this is set (resolveOrganization).
   */
  impersonation?: ImpersonationInfo | undefined;
}

export interface ImpersonationInfo {
  id: string;
  actorMemberId: string;
  actorName: string;
  targetMemberId: string;
  targetName: string;
  startedAt: Date;
  expiresAt: Date;
}
