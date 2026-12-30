import type { RequestHandler } from 'express';
import { ErrorCode } from '@buildora/shared';
import {
  verifyOrganizationAccess,
  type OrganizationAccessDeps,
} from '../modules/authz/organization-access.js';
import { AppError } from '../shared/errors/app-error.js';
import { isUuid } from '../shared/ids.js';
import { requestMeta } from '../shared/request-meta.js';
import { getAuth } from './authenticate.js';

export const ORGANIZATION_HEADER = 'x-organization-id';

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
/** The one change allowed while viewing as a member: stopping it. */
const STOP_IMPERSONATION = { method: 'DELETE', path: '/impersonation' };

/**
 * Establishes the verified tenant context for every tenant route
 * (docs/TENANT_ISOLATION.md §3.1). The X-Organization-Id header only *selects* a
 * workspace; it is trusted only after an ACTIVE membership is confirmed.
 */
export function resolveOrganization(deps: OrganizationAccessDeps): RequestHandler {
  return async (req, _res, next) => {
    const auth = getAuth(req);
    const organizationId = req.get(ORGANIZATION_HEADER);
    if (!organizationId || !isUuid(organizationId)) {
      throw new AppError(
        ErrorCode.ORGANIZATION_HEADER_REQUIRED,
        'Select an organization (X-Organization-Id header) to continue.',
      );
    }
    req.tenant = await verifyOrganizationAccess(deps, req, organizationId, auth);
    // Viewing as a member is strictly read-only: refuse every change except stopping.
    if (
      req.tenant.impersonation &&
      UNSAFE_METHODS.has(req.method) &&
      !(req.method === STOP_IMPERSONATION.method && req.path === STOP_IMPERSONATION.path)
    ) {
      throw new AppError(
        ErrorCode.IMPERSONATION_READ_ONLY,
        'You are viewing as another member. Stop viewing as them to make changes.',
      );
    }
    // Lets requirePermission() record refusals in the security log.
    req.recordSecurityEvent = (event) => deps.securityEvents.record(requestMeta(req), event);
    next();
  };
}
