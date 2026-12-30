import { Router, type RequestHandler } from 'express';
import { organizationProfileSchema } from '@buildora/shared';
import { getTenant } from '../../middlewares/authenticate.js';
import { requirePermission } from '../../middlewares/require-permission.js';
import { validate, validated } from '../../middlewares/validate.js';
import type { OrganizationProfileService } from './profile.service.js';

/** /organization/profile — the letterhead and bank details printed on PDFs. */
export function organizationProfileRoutes(service: OrganizationProfileService): Router {
  const r = Router();
  r.get('/', requirePermission('org.settings.view'), (async (req, res) => {
    res.json({ data: await service.get(getTenant(req)) });
  }) satisfies RequestHandler);
  r.put(
    '/',
    requirePermission('org.settings.manage'),
    validate({ body: organizationProfileSchema }),
    (async (req, res) => {
      res.json({
        data: await service.update(
          getTenant(req),
          validated(req, 'body', organizationProfileSchema),
        ),
      });
    }) satisfies RequestHandler,
  );
  return r;
}
