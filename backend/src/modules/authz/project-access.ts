import { ErrorCode, type PermissionKey } from '@buildora/shared';
import { AppError, NotFoundError } from '../../shared/errors/app-error.js';
import type { TenantContext } from '../../types/context.js';

/**
 * Project-scoped authorization (docs/SECURITY.md §3, check #4).
 *
 * A member holds a permission in a project when they hold it organization-wide OR
 * through a role granted for that project only. Routes guarded with
 * `requireScopedPermission(key)` let in anyone who holds the key somewhere; the
 * service then MUST call one of these helpers with the project the record belongs
 * to (read from the database, never from client input).
 */
export function hasProjectPermission(
  ctx: Pick<TenantContext, 'permissions' | 'projectPermissions'>,
  projectId: string,
  key: PermissionKey,
): boolean {
  return ctx.permissions.has(key) || (ctx.projectPermissions.get(projectId)?.has(key) ?? false);
}

/**
 * Projects in which the member holds `key`: `'all'` for an organization-wide grant,
 * otherwise the explicit list (possibly empty). Use it to filter lists.
 */
export function projectsWith(
  ctx: Pick<TenantContext, 'permissions' | 'projectPermissions'>,
  key: PermissionKey,
): 'all' | string[] {
  if (ctx.permissions.has(key)) return 'all';
  return [...ctx.projectPermissions].filter(([, keys]) => keys.has(key)).map(([id]) => id);
}

/**
 * Throw unless the member may do `key` in the project. Someone who cannot even SEE
 * the project gets 404 (indistinguishable from "does not exist"); someone who can
 * see it but lacks the action gets 403.
 */
export function assertProjectPermission(
  ctx: Pick<TenantContext, 'permissions' | 'projectPermissions'>,
  projectId: string,
  key: PermissionKey,
  notFoundMessage = 'Not found.',
): void {
  if (hasProjectPermission(ctx, projectId, key)) return;
  const canSee =
    hasProjectPermission(ctx, projectId, 'project.view') ||
    hasProjectPermission(ctx, projectId, 'property.view');
  if (!canSee) throw new NotFoundError(notFoundMessage);
  throw new AppError(ErrorCode.FORBIDDEN, 'You do not have permission to do this.');
}
