import { Router, type Request, type RequestHandler } from 'express';
import * as yup from 'yup';
import {
  inventoryItemInputSchema,
  inventoryItemListQuerySchema,
  inventoryItemUpdateSchema,
  projectConsumptionQuerySchema,
  stockAdjustmentSchema,
  stockBalanceQuerySchema,
  stockCancelSchema,
  stockDecisionSchema,
  stockDocumentListQuerySchema,
  stockIssueSchema,
  stockLedgerQuerySchema,
  stockReturnSchema,
  stockTransferSchema,
  uuidString,
  warehouseInputSchema,
  warehouseUpdateSchema,
} from '@buildora/shared';
import { getTenant } from '../../middlewares/authenticate.js';
import { requirePermission } from '../../middlewares/require-permission.js';
import { validate, validated } from '../../middlewares/validate.js';
import type { StockService } from './stock.service.js';

const itemParams = yup.object({ itemId: uuidString().required() });
const warehouseParams = yup.object({ warehouseId: uuidString().required() });
const documentParams = yup.object({ documentId: uuidString().required() });
const warehouseListQuery = yup.object({ includeArchived: yup.boolean().default(false) });

/**
 * /organization/stock: materials inventory (Phase 7.2). Every permission is
 * organization-wide; `inventory.view` reads everything. Approving an adjustment also
 * needs to be someone other than its requester (checked in the service and the database).
 */
export function stockRoutes(service: StockService): Router {
  const t = getTenant;
  const itemId = (req: Request) => validated(req, 'params', itemParams).itemId;
  const warehouseId = (req: Request) => validated(req, 'params', warehouseParams).warehouseId;
  const documentId = (req: Request) => validated(req, 'params', documentParams).documentId;

  const h = {
    listItems: (async (req, res) => {
      const { items, meta } = await service.listItems(
        t(req),
        validated(req, 'query', inventoryItemListQuerySchema),
      );
      res.json({ data: items, meta });
    }) satisfies RequestHandler,
    createItem: (async (req, res) => {
      res.status(201).json({
        data: await service.createItem(t(req), validated(req, 'body', inventoryItemInputSchema)),
      });
    }) satisfies RequestHandler,
    getItem: (async (req, res) => {
      res.json({ data: await service.getItem(t(req), itemId(req)) });
    }) satisfies RequestHandler,
    updateItem: (async (req, res) => {
      res.json({
        data: await service.updateItem(
          t(req),
          itemId(req),
          validated(req, 'body', inventoryItemUpdateSchema),
        ),
      });
    }) satisfies RequestHandler,
    archiveItem: (async (req, res) => {
      await service.archiveItem(t(req), itemId(req));
      res.status(204).end();
    }) satisfies RequestHandler,
    listWarehouses: (async (req, res) => {
      const q = validated(req, 'query', warehouseListQuery);
      res.json({ data: await service.listWarehouses(t(req), q.includeArchived) });
    }) satisfies RequestHandler,
    createWarehouse: (async (req, res) => {
      res.status(201).json({
        data: await service.createWarehouse(t(req), validated(req, 'body', warehouseInputSchema)),
      });
    }) satisfies RequestHandler,
    updateWarehouse: (async (req, res) => {
      res.json({
        data: await service.updateWarehouse(
          t(req),
          warehouseId(req),
          validated(req, 'body', warehouseUpdateSchema),
        ),
      });
    }) satisfies RequestHandler,
    archiveWarehouse: (async (req, res) => {
      await service.archiveWarehouse(t(req), warehouseId(req));
      res.status(204).end();
    }) satisfies RequestHandler,
    balances: (async (req, res) => {
      res.json({
        data: await service.balances(t(req), validated(req, 'query', stockBalanceQuerySchema)),
      });
    }) satisfies RequestHandler,
    ledger: (async (req, res) => {
      const { items, meta } = await service.ledger(
        t(req),
        validated(req, 'query', stockLedgerQuerySchema),
      );
      res.json({ data: items, meta });
    }) satisfies RequestHandler,
    consumption: (async (req, res) => {
      const q = validated(req, 'query', projectConsumptionQuerySchema);
      res.json({ data: await service.projectConsumption(t(req), q.projectId) });
    }) satisfies RequestHandler,
    listDocuments: (async (req, res) => {
      const { items, meta } = await service.listDocuments(
        t(req),
        validated(req, 'query', stockDocumentListQuerySchema),
      );
      res.json({ data: items, meta });
    }) satisfies RequestHandler,
    getDocument: (async (req, res) => {
      res.json({ data: await service.getDocument(t(req), documentId(req)) });
    }) satisfies RequestHandler,
    issue: (async (req, res) => {
      res
        .status(201)
        .json({ data: await service.issue(t(req), validated(req, 'body', stockIssueSchema)) });
    }) satisfies RequestHandler,
    return: (async (req, res) => {
      res
        .status(201)
        .json({ data: await service.return(t(req), validated(req, 'body', stockReturnSchema)) });
    }) satisfies RequestHandler,
    transfer: (async (req, res) => {
      res.status(201).json({
        data: await service.transfer(t(req), validated(req, 'body', stockTransferSchema)),
      });
    }) satisfies RequestHandler,
    adjust: (async (req, res) => {
      res.status(201).json({
        data: await service.requestAdjustment(
          t(req),
          validated(req, 'body', stockAdjustmentSchema),
        ),
      });
    }) satisfies RequestHandler,
    decide: (async (req, res) => {
      res.json({
        data: await service.decideAdjustment(
          t(req),
          documentId(req),
          validated(req, 'body', stockDecisionSchema),
        ),
      });
    }) satisfies RequestHandler,
    withdraw: (async (req, res) => {
      res.json({
        data: await service.withdrawAdjustment(
          t(req),
          documentId(req),
          validated(req, 'body', stockCancelSchema),
        ),
      });
    }) satisfies RequestHandler,
  };

  const view = requirePermission('inventory.view');
  const r = Router();

  r.get('/items', view, validate({ query: inventoryItemListQuerySchema }), h.listItems);
  r.post(
    '/items',
    requirePermission('inventory.item.manage'),
    validate({ body: inventoryItemInputSchema }),
    h.createItem,
  );
  r.get('/items/:itemId', view, validate({ params: itemParams }), h.getItem);
  r.put(
    '/items/:itemId',
    requirePermission('inventory.item.manage'),
    validate({ params: itemParams, body: inventoryItemUpdateSchema }),
    h.updateItem,
  );
  r.post(
    '/items/:itemId/archive',
    requirePermission('inventory.item.manage'),
    validate({ params: itemParams }),
    h.archiveItem,
  );

  r.get('/warehouses', view, validate({ query: warehouseListQuery }), h.listWarehouses);
  r.post(
    '/warehouses',
    requirePermission('inventory.warehouse.manage'),
    validate({ body: warehouseInputSchema }),
    h.createWarehouse,
  );
  r.put(
    '/warehouses/:warehouseId',
    requirePermission('inventory.warehouse.manage'),
    validate({ params: warehouseParams, body: warehouseUpdateSchema }),
    h.updateWarehouse,
  );
  r.post(
    '/warehouses/:warehouseId/archive',
    requirePermission('inventory.warehouse.manage'),
    validate({ params: warehouseParams }),
    h.archiveWarehouse,
  );

  r.get('/balances', view, validate({ query: stockBalanceQuerySchema }), h.balances);
  r.get('/ledger', view, validate({ query: stockLedgerQuerySchema }), h.ledger);
  r.get('/consumption', view, validate({ query: projectConsumptionQuerySchema }), h.consumption);

  r.get('/documents', view, validate({ query: stockDocumentListQuerySchema }), h.listDocuments);
  r.get('/documents/:documentId', view, validate({ params: documentParams }), h.getDocument);
  r.post(
    '/issues',
    requirePermission('inventory.stock.issue'),
    validate({ body: stockIssueSchema }),
    h.issue,
  );
  r.post(
    '/returns',
    requirePermission('inventory.stock.issue'),
    validate({ body: stockReturnSchema }),
    h.return,
  );
  r.post(
    '/transfers',
    requirePermission('inventory.stock.transfer'),
    validate({ body: stockTransferSchema }),
    h.transfer,
  );
  r.post(
    '/adjustments',
    requirePermission('inventory.stock.adjust'),
    validate({ body: stockAdjustmentSchema }),
    h.adjust,
  );
  r.post(
    '/documents/:documentId/decision',
    requirePermission('inventory.adjust.approve'),
    validate({ params: documentParams, body: stockDecisionSchema }),
    h.decide,
  );
  r.post(
    '/documents/:documentId/withdraw',
    requirePermission('inventory.stock.adjust'),
    validate({ params: documentParams, body: stockCancelSchema }),
    h.withdraw,
  );
  return r;
}
