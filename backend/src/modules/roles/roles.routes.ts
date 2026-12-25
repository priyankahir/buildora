import { Router, type RequestHandler } from 'express';
import { getTenant } from '../../middlewares/authenticate.js';
import { requirePermission } from '../../middlewares/require-permission.js';
import type { RolesService } from './roles.service.js';

/** /organization/roles — read-only in Phase 2; the role editor arrives in Phase 5. */
export function rolesRoutes(service: RolesService): Router {
  const list: RequestHandler = async (req, res) => {
    res.json({ data: await service.list(getTenant(req)) });
  };
  const router = Router();
  router.get('/', requirePermission('org.role.view'), list);
  return router;
}

/** /permissions — the permission catalogue. Authenticated, not tenant-specific. */
export function permissionsRoutes(service: RolesService): Router {
  const router = Router();
  router.get('/', (_req, res) => {
    res.json({ data: service.catalogue() });
  });
  return router;
}
