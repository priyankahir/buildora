import { Router, type RequestHandler } from 'express';
import * as yup from 'yup';
import {
  projectInputSchema,
  projectListQuerySchema,
  projectUpdateSchema,
  uuidString,
} from '@buildora/shared';
import { getTenant } from '../../middlewares/authenticate.js';
import {
  requirePermission,
  requireScopedPermission,
} from '../../middlewares/require-permission.js';
import { validate, validated } from '../../middlewares/validate.js';
import type { ProjectsService } from './projects.service.js';

const projectParams = yup.object({ projectId: uuidString().required() });

/**
 * /organization/projects. Listing and reading need `project.view` organization-wide
 * or for that project; the service enforces the per-project check (404 otherwise).
 * Creating a project needs organization-wide `project.create`.
 */
export function projectsRoutes(service: ProjectsService): Router {
  const list: RequestHandler = async (req, res) => {
    const { items, meta } = await service.list(
      getTenant(req),
      validated(req, 'query', projectListQuerySchema),
    );
    res.json({ data: items, meta });
  };
  const get: RequestHandler = async (req, res) => {
    res.json({
      data: await service.get(getTenant(req), validated(req, 'params', projectParams).projectId),
    });
  };
  const create: RequestHandler = async (req, res) => {
    res.status(201).json({
      data: await service.create(getTenant(req), validated(req, 'body', projectInputSchema)),
    });
  };
  const update: RequestHandler = async (req, res) => {
    const { projectId } = validated(req, 'params', projectParams);
    res.json({
      data: await service.update(
        getTenant(req),
        projectId,
        validated(req, 'body', projectUpdateSchema),
      ),
    });
  };
  const archive: RequestHandler = async (req, res) => {
    await service.archive(getTenant(req), validated(req, 'params', projectParams).projectId);
    res.status(204).end();
  };

  const router = Router();
  router.get(
    '/',
    requireScopedPermission('project.view'),
    validate({ query: projectListQuerySchema }),
    list,
  );
  router.post(
    '/',
    requirePermission('project.create'),
    validate({ body: projectInputSchema }),
    create,
  );
  router.get(
    '/:projectId',
    requireScopedPermission('project.view'),
    validate({ params: projectParams }),
    get,
  );
  router.put(
    '/:projectId',
    requireScopedPermission('project.edit'),
    validate({ params: projectParams, body: projectUpdateSchema }),
    update,
  );
  router.post(
    '/:projectId/archive',
    requireScopedPermission('project.archive'),
    validate({ params: projectParams }),
    archive,
  );
  return router;
}
