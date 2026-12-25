import { Router, type RequestHandler } from 'express';
import { getTenant } from '../../middlewares/authenticate.js';
import { requirePermission } from '../../middlewares/require-permission.js';
import { validate, validated } from '../../middlewares/validate.js';
import { cursorQuerySchema } from '../../shared/pagination.js';
import type { MembersService } from './members.service.js';

/** /organization/members — read-only in Phase 2; invitations and changes arrive in Phase 4. */
export function membersRoutes(service: MembersService): Router {
  const list: RequestHandler = async (req, res) => {
    const query = validated(req, 'query', cursorQuerySchema);
    const { items, meta } = await service.list(getTenant(req), query);
    res.json({ data: items, meta });
  };

  const router = Router();
  router.get(
    '/',
    requirePermission('org.member.view'),
    validate({ query: cursorQuerySchema }),
    list,
  );
  return router;
}
