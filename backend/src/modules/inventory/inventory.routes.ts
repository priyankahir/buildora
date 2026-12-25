import { Router, type RequestHandler } from 'express';
import * as yup from 'yup';
import {
  buildingInputSchema,
  buildingUpdateSchema,
  bulkUnitsSchema,
  unitCreateSchema,
  unitListQuerySchema,
  unitPricingSchema,
  unitStatusSchema,
  unitUpdateSchema,
  uuidString,
} from '@buildora/shared';
import { getTenant } from '../../middlewares/authenticate.js';
import { requireScopedPermission } from '../../middlewares/require-permission.js';
import { validate, validated } from '../../middlewares/validate.js';
import type { InventoryService } from './inventory.service.js';

const projectParams = yup.object({ projectId: uuidString().required() });
const buildingParams = yup.object({ buildingId: uuidString().required() });
const unitParams = yup.object({ unitId: uuidString().required() });

/**
 * Buildings, floors and units. Every guard is project-scoped: the route lets in
 * members who hold the permission somewhere, and the service checks the project the
 * record actually belongs to (unknown or invisible records → 404).
 */
export function inventoryRoutes(service: InventoryService): Router {
  const t = getTenant;
  const handlers = {
    listBuildings: (async (req, res) => {
      res.json({
        data: await service.listBuildings(
          t(req),
          validated(req, 'params', projectParams).projectId,
        ),
      });
    }) satisfies RequestHandler,
    createBuilding: (async (req, res) => {
      const { projectId } = validated(req, 'params', projectParams);
      res.status(201).json({
        data: await service.createBuilding(
          t(req),
          projectId,
          validated(req, 'body', buildingInputSchema),
        ),
      });
    }) satisfies RequestHandler,
    updateBuilding: (async (req, res) => {
      const { buildingId } = validated(req, 'params', buildingParams);
      await service.updateBuilding(
        t(req),
        buildingId,
        validated(req, 'body', buildingUpdateSchema),
      );
      res.status(204).end();
    }) satisfies RequestHandler,
    deleteBuilding: (async (req, res) => {
      await service.deleteBuilding(t(req), validated(req, 'params', buildingParams).buildingId);
      res.status(204).end();
    }) satisfies RequestHandler,
    inventory: (async (req, res) => {
      res.json({
        data: await service.buildingInventory(
          t(req),
          validated(req, 'params', buildingParams).buildingId,
        ),
      });
    }) satisfies RequestHandler,
    bulk: (async (req, res) => {
      const { buildingId } = validated(req, 'params', buildingParams);
      res.status(201).json({
        data: await service.bulkCreateUnits(
          t(req),
          buildingId,
          validated(req, 'body', bulkUnitsSchema),
        ),
      });
    }) satisfies RequestHandler,
    listUnits: (async (req, res) => {
      const { items, meta } = await service.listUnits(
        t(req),
        validated(req, 'query', unitListQuerySchema),
      );
      res.json({ data: items, meta });
    }) satisfies RequestHandler,
    getUnit: (async (req, res) => {
      res.json({
        data: await service.getUnit(t(req), validated(req, 'params', unitParams).unitId),
      });
    }) satisfies RequestHandler,
    createUnit: (async (req, res) => {
      res
        .status(201)
        .json({ data: await service.createUnit(t(req), validated(req, 'body', unitCreateSchema)) });
    }) satisfies RequestHandler,
    updateUnit: (async (req, res) => {
      const { unitId } = validated(req, 'params', unitParams);
      res.json({
        data: await service.updateUnit(t(req), unitId, validated(req, 'body', unitUpdateSchema)),
      });
    }) satisfies RequestHandler,
    pricing: (async (req, res) => {
      const { unitId } = validated(req, 'params', unitParams);
      res.json({
        data: await service.setPricing(t(req), unitId, validated(req, 'body', unitPricingSchema)),
      });
    }) satisfies RequestHandler,
    status: (async (req, res) => {
      const { unitId } = validated(req, 'params', unitParams);
      res.json({
        data: await service.setStatus(t(req), unitId, validated(req, 'body', unitStatusSchema)),
      });
    }) satisfies RequestHandler,
    deleteUnit: (async (req, res) => {
      await service.deleteUnit(t(req), validated(req, 'params', unitParams).unitId);
      res.status(204).end();
    }) satisfies RequestHandler,
  };

  const r = Router();
  r.get(
    '/projects/:projectId/buildings',
    requireScopedPermission('property.view'),
    validate({ params: projectParams }),
    handlers.listBuildings,
  );
  r.post(
    '/projects/:projectId/buildings',
    requireScopedPermission('property.create'),
    validate({ params: projectParams, body: buildingInputSchema }),
    handlers.createBuilding,
  );
  r.put(
    '/buildings/:buildingId',
    requireScopedPermission('property.edit'),
    validate({ params: buildingParams, body: buildingUpdateSchema }),
    handlers.updateBuilding,
  );
  r.delete(
    '/buildings/:buildingId',
    requireScopedPermission('property.delete'),
    validate({ params: buildingParams }),
    handlers.deleteBuilding,
  );
  r.get(
    '/buildings/:buildingId/inventory',
    requireScopedPermission('property.view'),
    validate({ params: buildingParams }),
    handlers.inventory,
  );
  r.post(
    '/buildings/:buildingId/units/bulk',
    requireScopedPermission('property.create'),
    validate({ params: buildingParams, body: bulkUnitsSchema }),
    handlers.bulk,
  );
  r.get(
    '/units',
    requireScopedPermission('property.view'),
    validate({ query: unitListQuerySchema }),
    handlers.listUnits,
  );
  r.post(
    '/units',
    requireScopedPermission('property.create'),
    validate({ body: unitCreateSchema }),
    handlers.createUnit,
  );
  r.get(
    '/units/:unitId',
    requireScopedPermission('property.view'),
    validate({ params: unitParams }),
    handlers.getUnit,
  );
  r.put(
    '/units/:unitId',
    requireScopedPermission('property.edit'),
    validate({ params: unitParams, body: unitUpdateSchema }),
    handlers.updateUnit,
  );
  r.put(
    '/units/:unitId/pricing',
    requireScopedPermission('property.pricing.edit'),
    validate({ params: unitParams, body: unitPricingSchema }),
    handlers.pricing,
  );
  // property.edit or property.block (depending on the target status) is checked by the service.
  r.post(
    '/units/:unitId/status',
    requireScopedPermission('property.view'),
    validate({ params: unitParams, body: unitStatusSchema }),
    handlers.status,
  );
  r.delete(
    '/units/:unitId',
    requireScopedPermission('property.delete'),
    validate({ params: unitParams }),
    handlers.deleteUnit,
  );
  return r;
}
