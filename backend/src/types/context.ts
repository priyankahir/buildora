import type { PermissionKey } from '@buildora/shared';

/** Who is calling. Set by the `authenticate` middleware. */
export interface AuthenticatedUser {
  userId: string;
  /** Session id (Phase 4); null for non-session callers in tests. */
  sessionId: string | null;
}

/**
 * The verified organization context of a tenant request. Built ONLY by
 * `resolveOrganization` after checking an ACTIVE membership — never from raw input.
 */
export interface TenantContext {
  userId: string;
  organizationId: string;
  memberId: string;
  roles: readonly string[];
  permissions: ReadonlySet<PermissionKey>;
  requestId: string | undefined;
}
