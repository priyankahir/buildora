import { Router } from 'express';
import {
  createOrganizationSchema,
  updateOrganizationSchema,
  updateSecuritySettingsSchema,
} from '@buildora/shared';
import { requirePermission } from '../../middlewares/require-permission.js';
import { validate } from '../../middlewares/validate.js';
import type { createOrganizationsController } from './organizations.controller.js';

type Controller = ReturnType<typeof createOrganizationsController>;

/** POST /organizations — authenticated, no tenant context yet (the org is being created). */
export function organizationCreationRoutes(controller: Controller): Router {
  const router = Router();
  router.post('/', validate({ body: createOrganizationSchema }), controller.create);
  return router;
}

/** /organization — the CURRENT organization (from the verified tenant context). */
export function currentOrganizationRoutes(controller: Controller): Router {
  const router = Router();
  router.get('/', requirePermission('org.settings.view'), controller.getCurrent);
  router.patch(
    '/',
    requirePermission('org.settings.manage'),
    validate({ body: updateOrganizationSchema }),
    controller.updateCurrent,
  );
  router.put(
    '/security',
    requirePermission('org.settings.manage'),
    validate({ body: updateSecuritySettingsSchema }),
    controller.updateSecurity,
  );
  return router;
}
