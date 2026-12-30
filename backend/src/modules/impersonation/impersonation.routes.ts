import { Router, type RequestHandler } from 'express';
import { startImpersonationSchema } from '@buildora/shared';
import { getAuth, getTenant } from '../../middlewares/authenticate.js';
import { allowAnyMember, requirePermission } from '../../middlewares/require-permission.js';
import { validate, validated } from '../../middlewares/validate.js';
import type { ImpersonationService } from './impersonation.service.js';

/**
 * /organization/impersonation — owner "View as member".
 * The current session is part of GET /me/organizations/:id/context (`impersonation`).
 */
export function impersonationRoutes(service: ImpersonationService): Router {
  const start: RequestHandler = async (req, res) => {
    const { memberId } = validated(req, 'body', startImpersonationSchema);
    res.status(201).json({ data: await service.start(getTenant(req), getAuth(req), memberId) });
  };
  const stop: RequestHandler = async (req, res) => {
    await service.stop(getTenant(req));
    res.status(204).end();
  };

  const router = Router();
  router.post(
    '/',
    requirePermission('org.member.impersonate'),
    validate({ body: startImpersonationSchema }),
    start,
  );
  // While viewing as a member the context carries THAT member's permissions, so stopping
  // cannot require the owner's permission: it only ever ends the caller's own session.
  router.delete('/', allowAnyMember(), stop);
  return router;
}
