import type { RequestHandler } from 'express';
import { ErrorCode } from '@buildora/shared';
import {
  verifyOrganizationAccess,
  type OrganizationAccessDeps,
} from '../modules/authz/organization-access.js';
import { AppError } from '../shared/errors/app-error.js';
import { isUuid } from '../shared/ids.js';
import { getAuth } from './authenticate.js';

export const ORGANIZATION_HEADER = 'x-organization-id';

/**
 * Establishes the verified tenant context for every tenant route
 * (docs/TENANT_ISOLATION.md §3.1). The X-Organization-Id header only *selects* a
 * workspace; it is trusted only after an ACTIVE membership is confirmed.
 */
export function resolveOrganization(deps: OrganizationAccessDeps): RequestHandler {
  return async (req, _res, next) => {
    const { userId } = getAuth(req);
    const organizationId = req.get(ORGANIZATION_HEADER);
    if (!organizationId || !isUuid(organizationId)) {
      throw new AppError(
        ErrorCode.ORGANIZATION_HEADER_REQUIRED,
        'Select an organization (X-Organization-Id header) to continue.',
      );
    }
    req.tenant = await verifyOrganizationAccess(deps, req, organizationId, userId);
    next();
  };
}
