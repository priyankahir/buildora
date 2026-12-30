import { Router, type RequestHandler } from 'express';
import { getTenant } from '../../middlewares/authenticate.js';
import { allowAnyMember } from '../../middlewares/require-permission.js';
import type { DashboardService } from './dashboard.service.js';

/**
 * /organization/dashboard — open to every active member: the service returns only the
 * sections (and only the projects) the member's own permissions allow; the rest are null.
 */
export function dashboardRoutes(service: DashboardService): Router {
  const r = Router();
  r.get('/', allowAnyMember(), (async (req, res) => {
    res.json({ data: await service.summary(getTenant(req)) });
  }) satisfies RequestHandler);
  return r;
}
