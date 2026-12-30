import { Router, type RequestHandler } from 'express';
import { getAuth, getTenant } from '../../middlewares/authenticate.js';
import { requirePermission } from '../../middlewares/require-permission.js';
import { requestMeta } from '../../shared/request-meta.js';
import type { SampleDataService } from './sample-data.service.js';

/**
 * POST /organizations/sample — authenticated, not tenant-scoped (the organization is
 * being created). 201 with a new sample, 200 with the one the user already has.
 */
export function sampleCreationRoutes(service: SampleDataService): Router {
  const r = Router();
  r.post('/sample', (async (req, res) => {
    const { organization, created } = await service.create(getAuth(req).userId, requestMeta(req));
    res.status(created ? 201 : 200).json({ data: organization });
  }) satisfies RequestHandler);
  return r;
}

/** /organization/sample — the current organization, if it is a sample. */
export function sampleTenantRoutes(service: SampleDataService): Router {
  const r = Router();
  r.post('/close', requirePermission('org.settings.manage'), (async (req, res) => {
    await service.close(getTenant(req));
    res.status(204).end();
  }) satisfies RequestHandler);
  return r;
}
