import { Router, type RequestHandler } from 'express';
import * as yup from 'yup';
import {
  setMemberRolesSchema,
  setMemberStatusSchema,
  setProjectRolesSchema,
  uuidString,
} from '@buildora/shared';
import { getTenant } from '../../middlewares/authenticate.js';
import { requirePermission } from '../../middlewares/require-permission.js';
import { validate, validated } from '../../middlewares/validate.js';
import { cursorQuerySchema } from '../../shared/pagination.js';
import type { MembersService } from './members.service.js';

const memberParams = yup.object({ memberId: uuidString().required() });

/** /organization/members */
export function membersRoutes(service: MembersService): Router {
  const list: RequestHandler = async (req, res) => {
    const { items, meta } = await service.list(
      getTenant(req),
      validated(req, 'query', cursorQuerySchema),
    );
    res.json({ data: items, meta });
  };
  const setStatus: RequestHandler = async (req, res) => {
    const { memberId } = validated(req, 'params', memberParams);
    await service.setStatus(
      getTenant(req),
      memberId,
      validated(req, 'body', setMemberStatusSchema).status,
    );
    res.status(204).end();
  };
  const setRoles: RequestHandler = async (req, res) => {
    const { memberId } = validated(req, 'params', memberParams);
    await service.setRoles(
      getTenant(req),
      memberId,
      validated(req, 'body', setMemberRolesSchema).roleIds,
    );
    res.status(204).end();
  };
  const setProjectRoles: RequestHandler = async (req, res) => {
    const { memberId } = validated(req, 'params', memberParams);
    const { projectId, roleIds } = validated(req, 'body', setProjectRolesSchema);
    await service.setProjectRoles(getTenant(req), memberId, projectId, roleIds);
    res.status(204).end();
  };
  const remove: RequestHandler = async (req, res) => {
    await service.remove(getTenant(req), validated(req, 'params', memberParams).memberId);
    res.status(204).end();
  };

  const router = Router();
  router.get(
    '/',
    requirePermission('org.member.view'),
    validate({ query: cursorQuerySchema }),
    list,
  );
  router.patch(
    '/:memberId',
    requirePermission('org.member.manage'),
    validate({ params: memberParams, body: setMemberStatusSchema }),
    setStatus,
  );
  router.put(
    '/:memberId/roles',
    requirePermission('org.member.manage'),
    validate({ params: memberParams, body: setMemberRolesSchema }),
    setRoles,
  );
  router.put(
    '/:memberId/project-roles',
    requirePermission('org.member.manage'),
    validate({ params: memberParams, body: setProjectRolesSchema }),
    setProjectRoles,
  );
  router.delete(
    '/:memberId',
    requirePermission('org.member.manage'),
    validate({ params: memberParams }),
    remove,
  );
  return router;
}
