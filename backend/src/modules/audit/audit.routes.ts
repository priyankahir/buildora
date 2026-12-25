import { Router, type RequestHandler } from 'express';
import { auditLogQuerySchema } from '@buildora/shared';
import { getTenant } from '../../middlewares/authenticate.js';
import { requirePermission } from '../../middlewares/require-permission.js';
import { validate, validated } from '../../middlewares/validate.js';
import type { AuditService } from './audit.service.js';

/** /organization/audit-logs — read-only; nothing in the API can edit or delete entries. */
export function auditRoutes(service: AuditService): Router {
  const list: RequestHandler = async (req, res) => {
    const { items, meta } = await service.list(
      getTenant(req),
      validated(req, 'query', auditLogQuerySchema),
    );
    res.json({ data: items, meta });
  };
  const router = Router();
  router.get(
    '/',
    requirePermission('org.audit.view'),
    validate({ query: auditLogQuerySchema }),
    list,
  );
  return router;
}
