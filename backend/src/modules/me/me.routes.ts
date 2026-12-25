import { Router, type RequestHandler } from 'express';
import * as yup from 'yup';
import { uuidString } from '@buildora/shared';
import { getAuth } from '../../middlewares/authenticate.js';
import { validate, validated } from '../../middlewares/validate.js';
import type { MeService } from './me.service.js';

const organizationParams = yup.object({ organizationId: uuidString().required() });
const lastOrganizationBody = yup.object({ organizationId: uuidString().required() });

/** /me — the signed-in user's own data. Authenticated; no tenant header needed. */
export function meRoutes(service: MeService): Router {
  const listOrganizations: RequestHandler = async (req, res) => {
    res.json({ data: await service.listOrganizations(getAuth(req).userId) });
  };

  const organizationContext: RequestHandler = async (req, res) => {
    const { organizationId } = validated(req, 'params', organizationParams);
    res.json({
      data: await service.getOrganizationContext(req, getAuth(req).userId, organizationId),
    });
  };

  const setLastOrganization: RequestHandler = async (req, res) => {
    const { organizationId } = validated(req, 'body', lastOrganizationBody);
    await service.setLastOrganization(getAuth(req).userId, organizationId);
    res.status(204).end();
  };

  const router = Router();
  router.get('/organizations', listOrganizations);
  router.get(
    '/organizations/:organizationId/context',
    validate({ params: organizationParams }),
    organizationContext,
  );
  router.put('/last-organization', validate({ body: lastOrganizationBody }), setLastOrganization);
  return router;
}
