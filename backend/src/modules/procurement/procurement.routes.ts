import { Router, type Request, type RequestHandler } from 'express';
import * as yup from 'yup';
import {
  goodsReceiptInputSchema,
  procurementReasonSchema,
  procurementVersionSchema,
  purchaseListQuerySchema,
  purchaseOrderInputSchema,
  purchaseRequestInputSchema,
  quotationInputSchema,
  uuidString,
} from '@buildora/shared';
import { getTenant } from '../../middlewares/authenticate.js';
import {
  requireAnyScopedPermission,
  requirePermission,
  requireScopedPermission,
} from '../../middlewares/require-permission.js';
import { validate, validated } from '../../middlewares/validate.js';
import type { PurchaseOrdersService } from './purchase-orders.service.js';
import type { PurchaseRequestsService } from './purchase-requests.service.js';

const idParams = yup.object({ id: uuidString().required() });
const orderListQuery = purchaseListQuerySchema.shape({ vendorId: uuidString().optional() });

/**
 * /organization/procurement (Phase 7.4).
 *
 * Purchase requests follow their project: the guards let in anyone holding a key in some
 * project, and the service checks the request's own project (requesters always see their
 * own requests). Quotations, orders and goods receipts are organization-level.
 */
export function procurementRoutes(
  requests: PurchaseRequestsService,
  orders: PurchaseOrdersService,
): Router {
  const t = getTenant;
  const id = (req: Request) => validated(req, 'params', idParams).id;
  const seeRequests = requireAnyScopedPermission(
    'procurement.request.view',
    'procurement.request.create',
    'procurement.quotation.manage',
    'procurement.po.view',
    'procurement.po.create',
  );
  const r = Router();

  // ─── Purchase requests ──────────────────────────────────────────────────────
  r.get('/requests', seeRequests, validate({ query: purchaseListQuerySchema }), (async (
    req,
    res,
  ) => {
    const { items, meta } = await requests.list(
      t(req),
      validated(req, 'query', purchaseListQuerySchema),
    );
    res.json({ data: items, meta });
  }) satisfies RequestHandler);
  r.post(
    '/requests',
    requireScopedPermission('procurement.request.create'),
    validate({ body: purchaseRequestInputSchema }),
    (async (req, res) => {
      res.status(201).json({
        data: await requests.create(t(req), validated(req, 'body', purchaseRequestInputSchema)),
      });
    }) satisfies RequestHandler,
  );
  r.get('/requests/:id', seeRequests, validate({ params: idParams }), (async (req, res) => {
    res.json({ data: await requests.get(t(req), id(req)) });
  }) satisfies RequestHandler);
  r.post(
    '/requests/:id/withdraw',
    requireScopedPermission('procurement.request.create'),
    validate({ params: idParams, body: procurementVersionSchema }),
    (async (req, res) => {
      res.json({
        data: await requests.withdraw(
          t(req),
          id(req),
          validated(req, 'body', procurementVersionSchema),
        ),
      });
    }) satisfies RequestHandler,
  );
  r.post(
    '/requests/:id/close',
    requireAnyScopedPermission('procurement.request.approve', 'procurement.po.create'),
    validate({ params: idParams, body: procurementReasonSchema }),
    (async (req, res) => {
      res.json({
        data: await requests.close(
          t(req),
          id(req),
          validated(req, 'body', procurementReasonSchema),
        ),
      });
    }) satisfies RequestHandler,
  );

  // ─── Quotations ─────────────────────────────────────────────────────────────
  r.get('/requests/:id/quotations', seeRequests, validate({ params: idParams }), (async (
    req,
    res,
  ) => {
    res.json({ data: await requests.listQuotations(t(req), id(req)) });
  }) satisfies RequestHandler);
  r.post(
    '/requests/:id/quotations',
    requirePermission('procurement.quotation.manage'),
    validate({ params: idParams, body: quotationInputSchema }),
    (async (req, res) => {
      res.status(201).json({
        data: await requests.recordQuotation(
          t(req),
          id(req),
          validated(req, 'body', quotationInputSchema),
        ),
      });
    }) satisfies RequestHandler,
  );
  r.post(
    '/quotations/:id/cancel',
    requirePermission('procurement.quotation.manage'),
    validate({ params: idParams, body: procurementVersionSchema }),
    (async (req, res) => {
      res.json({
        data: await requests.cancelQuotation(
          t(req),
          id(req),
          validated(req, 'body', procurementVersionSchema),
        ),
      });
    }) satisfies RequestHandler,
  );

  // ─── Purchase orders ────────────────────────────────────────────────────────
  r.get(
    '/orders',
    requirePermission('procurement.po.view'),
    validate({ query: orderListQuery }),
    (async (req, res) => {
      const { items, meta } = await orders.list(t(req), validated(req, 'query', orderListQuery));
      res.json({ data: items, meta });
    }) satisfies RequestHandler,
  );
  r.post(
    '/orders',
    requirePermission('procurement.po.create'),
    validate({ body: purchaseOrderInputSchema }),
    (async (req, res) => {
      res.status(201).json({
        data: await orders.create(t(req), validated(req, 'body', purchaseOrderInputSchema)),
      });
    }) satisfies RequestHandler,
  );
  r.get(
    '/orders/:id',
    requirePermission('procurement.po.view'),
    validate({ params: idParams }),
    (async (req, res) => {
      res.json({ data: await orders.get(t(req), id(req)) });
    }) satisfies RequestHandler,
  );
  const versionAction = (path: string, guard: RequestHandler, action: 'withdraw' | 'issue') =>
    r.post(path, guard, validate({ params: idParams, body: procurementVersionSchema }), (async (
      req,
      res,
    ) => {
      res.json({
        data: await orders[action](
          t(req),
          id(req),
          validated(req, 'body', procurementVersionSchema),
        ),
      });
    }) satisfies RequestHandler);
  const reasonAction = (path: string, action: 'cancel' | 'close') =>
    r.post(
      path,
      requirePermission('procurement.po.cancel'),
      validate({ params: idParams, body: procurementReasonSchema }),
      (async (req, res) => {
        res.json({
          data: await orders[action](
            t(req),
            id(req),
            validated(req, 'body', procurementReasonSchema),
          ),
        });
      }) satisfies RequestHandler,
    );
  versionAction('/orders/:id/withdraw', requirePermission('procurement.po.create'), 'withdraw');
  versionAction('/orders/:id/issue', requirePermission('procurement.po.create'), 'issue');
  reasonAction('/orders/:id/cancel', 'cancel');
  reasonAction('/orders/:id/close', 'close');
  r.post(
    '/orders/:id/receipts',
    requirePermission('procurement.grn.create'),
    validate({ params: idParams, body: goodsReceiptInputSchema }),
    (async (req, res) => {
      res.status(201).json({
        data: await orders.receive(
          t(req),
          id(req),
          validated(req, 'body', goodsReceiptInputSchema),
        ),
      });
    }) satisfies RequestHandler,
  );
  return r;
}
