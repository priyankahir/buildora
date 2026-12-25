import { Router, type RequestHandler } from 'express';
import * as yup from 'yup';
import { createInvitationSchema, uuidString } from '@buildora/shared';
import { getAuth, getTenant } from '../../middlewares/authenticate.js';
import { requirePermission } from '../../middlewares/require-permission.js';
import { validate, validated } from '../../middlewares/validate.js';
import { requestMeta } from '../../shared/request-meta.js';
import type { InvitationsService } from './invitations.service.js';

const idParams = yup.object({ invitationId: uuidString().required() });
const tokenParams = yup.object({
  token: yup
    .string()
    .matches(/^[A-Za-z0-9_-]{32,128}$/, 'This link is invalid')
    .required(),
});

/** /organization/invitations — managed by members with invite permission. */
export function organizationInvitationRoutes(service: InvitationsService): Router {
  const list: RequestHandler = async (req, res) => {
    res.json({ data: await service.listPending(getTenant(req)) });
  };
  const create: RequestHandler = async (req, res) => {
    res.status(201).json({
      data: await service.create(getTenant(req), validated(req, 'body', createInvitationSchema)),
    });
  };
  const revoke: RequestHandler = async (req, res) => {
    await service.revoke(getTenant(req), validated(req, 'params', idParams).invitationId);
    res.status(204).end();
  };

  const router = Router();
  router.get('/', requirePermission('org.member.view'), list);
  router.post(
    '/',
    requirePermission('org.member.invite'),
    validate({ body: createInvitationSchema }),
    create,
  );
  router.delete(
    '/:invitationId',
    requirePermission('org.member.invite'),
    validate({ params: idParams }),
    revoke,
  );
  return router;
}

/** /invitations/:token — preview is public (rate-limited); accepting needs sign-in. */
export function publicInvitationRoutes(
  service: InvitationsService,
  requireAuth: RequestHandler,
): Router {
  const preview: RequestHandler = async (req, res) => {
    res
      .set('Cache-Control', 'no-store')
      .json({ data: await service.preview(validated(req, 'params', tokenParams).token) });
  };
  const accept: RequestHandler = async (req, res) => {
    const result = await service.accept(
      getAuth(req).userId,
      validated(req, 'params', tokenParams).token,
      requestMeta(req),
    );
    res.json({ data: result });
  };

  const router = Router();
  router.get('/:token', validate({ params: tokenParams }), preview);
  router.post('/:token/accept', requireAuth, validate({ params: tokenParams }), accept);
  return router;
}
