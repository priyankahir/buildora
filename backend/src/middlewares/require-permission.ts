import type { RequestHandler } from 'express';
import { ErrorCode, type PermissionKey } from '@buildora/shared';
import { AppError } from '../shared/errors/app-error.js';
import { getTenant } from './authenticate.js';

/**
 * Backend-enforced RBAC (docs/SECURITY.md §3, check #3). The member must hold
 * EVERY listed permission in the current organization. Hiding a button in the UI
 * is never a substitute for this.
 */
export function requirePermission(
  ...required: [PermissionKey, ...PermissionKey[]]
): RequestHandler {
  return (req, _res, next) => {
    const tenant = getTenant(req);
    const missing = required.filter((key) => !tenant.permissions.has(key));
    if (missing.length > 0) {
      req.log.info({ missing, memberId: tenant.memberId }, 'Permission denied');
      throw new AppError(ErrorCode.FORBIDDEN, 'You do not have permission to do this.');
    }
    next();
  };
}
