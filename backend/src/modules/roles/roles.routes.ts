import { Router, type RequestHandler } from 'express';
import * as yup from 'yup';
import { roleInputSchema, uuidString } from '@buildora/shared';
import { getTenant } from '../../middlewares/authenticate.js';
import { requirePermission } from '../../middlewares/require-permission.js';
import { validate, validated } from '../../middlewares/validate.js';
import type { RolesService } from './roles.service.js';

const roleParams = yup.object({ roleId: uuidString().required() });

/** /organization/roles — list, plus the role editor (Phase 5). */
export function rolesRoutes(service: RolesService): Router {
  const list: RequestHandler = async (req, res) => {
    res.json({ data: await service.list(getTenant(req)) });
  };
  const create: RequestHandler = async (req, res) => {
    res.status(201).json({
      data: await service.create(getTenant(req), validated(req, 'body', roleInputSchema)),
    });
  };
  const update: RequestHandler = async (req, res) => {
    const { roleId } = validated(req, 'params', roleParams);
    res.json({
      data: await service.update(getTenant(req), roleId, validated(req, 'body', roleInputSchema)),
    });
  };
  const remove: RequestHandler = async (req, res) => {
    await service.remove(getTenant(req), validated(req, 'params', roleParams).roleId);
    res.status(204).end();
  };

  const router = Router();
  router.get('/', requirePermission('org.role.view'), list);
  router.post(
    '/',
    requirePermission('org.role.manage'),
    validate({ body: roleInputSchema }),
    create,
  );
  router.put(
    '/:roleId',
    requirePermission('org.role.manage'),
    validate({ params: roleParams, body: roleInputSchema }),
    update,
  );
  router.delete(
    '/:roleId',
    requirePermission('org.role.manage'),
    validate({ params: roleParams }),
    remove,
  );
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
