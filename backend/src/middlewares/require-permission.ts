import type { RequestHandler } from 'express';
import { ErrorCode, type PermissionKey } from '@buildora/shared';
import { AppError } from '../shared/errors/app-error.js';
import { getTenant } from './authenticate.js';

/**
 * Marker read by the route registry audit (`route-registry.ts`): every tenant route
 * must carry a permission guard, or an explicit `allowAnyMember()`.
 */
export const ROUTE_GUARD = Symbol.for('buildora.routeGuard');

export type RouteGuard =
  | { kind: 'permission'; permissions: PermissionKey[] }
  /** Held organization-wide or in at least one project; the service checks the project. */
  | { kind: 'scoped-permission'; permissions: PermissionKey[] }
  | { kind: 'any-member' };

export type GuardedHandler = RequestHandler & { [ROUTE_GUARD]?: RouteGuard };

/**
 * Backend-enforced RBAC (docs/SECURITY.md §3, check #3). The member must hold
 * EVERY listed permission in the current organization. Hiding a button in the UI
 * is never a substitute for this.
 */
export function requirePermission(
  ...required: [PermissionKey, ...PermissionKey[]]
): RequestHandler {
  const handler: GuardedHandler = (req, _res, next) => {
    const tenant = getTenant(req);
    const missing = required.filter((key) => !tenant.permissions.has(key));
    if (missing.length > 0) {
      req.log.info({ missing, memberId: tenant.memberId }, 'Permission denied');
      void req.recordSecurityEvent?.({
        type: 'PERMISSION_DENIED',
        organizationId: tenant.organizationId,
        userId: tenant.userId,
        metadata: { missing: missing.join(',') },
      });
      throw new AppError(ErrorCode.FORBIDDEN, 'You do not have permission to do this.');
    }
    next();
  };
  handler[ROUTE_GUARD] = { kind: 'permission', permissions: [...required] };
  return handler;
}

/**
 * For project-scoped resources (projects, buildings, units …). Lets the request through
 * when the member holds EVERY key organization-wide or within at least one project.
 * The service must then check the specific project with assertProjectPermission().
 */
export function requireScopedPermission(
  ...required: [PermissionKey, ...PermissionKey[]]
): RequestHandler {
  const handler: GuardedHandler = (req, _res, next) => {
    const tenant = getTenant(req);
    const holdsSomewhere = (key: PermissionKey) =>
      tenant.permissions.has(key) ||
      [...tenant.projectPermissions.values()].some((keys) => keys.has(key));
    const missing = required.filter((key) => !holdsSomewhere(key));
    if (missing.length > 0) {
      req.log.info({ missing, memberId: tenant.memberId }, 'Permission denied');
      void req.recordSecurityEvent?.({
        type: 'PERMISSION_DENIED',
        organizationId: tenant.organizationId,
        userId: tenant.userId,
        metadata: { missing: missing.join(',') },
      });
      throw new AppError(ErrorCode.FORBIDDEN, 'You do not have permission to do this.');
    }
    next();
  };
  handler[ROUTE_GUARD] = { kind: 'scoped-permission', permissions: [...required] };
  return handler;
}

/**
 * Explicitly mark a tenant route as open to every ACTIVE member (no specific
 * permission). Without this marker or requirePermission, the app refuses to start.
 */
export function allowAnyMember(): RequestHandler {
  const handler: GuardedHandler = (_req, _res, next) => {
    next();
  };
  handler[ROUTE_GUARD] = { kind: 'any-member' };
  return handler;
}
