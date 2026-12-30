import { Router, type Request, type RequestHandler } from 'express';
import * as yup from 'yup';
import {
  customerInputSchema,
  customerListQuerySchema,
  customerUpdateSchema,
  duplicateQuerySchema,
  kycDecisionSchema,
  kycInputSchema,
  uuidString,
} from '@buildora/shared';
import { getTenant } from '../../middlewares/authenticate.js';
import { requirePermission } from '../../middlewares/require-permission.js';
import { validate, validated, type RequestSchemas } from '../../middlewares/validate.js';
import { validateSensitive } from '../../middlewares/validate-sensitive.js';
import type { CustomersService } from './customers.service.js';

const customerParams = yup.object({ customerId: uuidString().required() });

/**
 * Messages for identity-number fields that never contain what was submitted (a PAN or
 * Aadhaar number must not come back in a 422 response).
 */
const KYC_SAFE_MESSAGES: Record<string, string> = {
  pan: 'PAN has 5 letters, 4 digits and 1 letter (e.g. ABCPE1234F)',
  aadhaar: 'Aadhaar has 12 digits',
};

const validateKyc = (schemas: RequestSchemas) => validateSensitive(schemas, KYC_SAFE_MESSAGES);

/** Responses carry personal data (and, for reveal, a full PAN): never store them in caches. */
const noStore: RequestHandler = (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
};

/**
 * /organization/customers. Customers belong to the organization, so every guard is an
 * organization-wide permission. KYC numbers are masked everywhere except the audited
 * reveal (customer.kyc.view).
 */
export function customersRoutes(service: CustomersService): Router {
  const t = getTenant;
  const id = (req: Request) => validated(req, 'params', customerParams).customerId;

  const handlers = {
    list: (async (req, res) => {
      const { items, meta } = await service.list(
        t(req),
        validated(req, 'query', customerListQuerySchema),
      );
      res.json({ data: items, meta });
    }) satisfies RequestHandler,
    duplicates: (async (req, res) => {
      res.json({
        data: await service.duplicates(t(req), validated(req, 'query', duplicateQuerySchema)),
      });
    }) satisfies RequestHandler,
    create: (async (req, res) => {
      res
        .status(201)
        .json({ data: await service.create(t(req), validated(req, 'body', customerInputSchema)) });
    }) satisfies RequestHandler,
    get: (async (req, res) => {
      res.json({ data: await service.get(t(req), id(req)) });
    }) satisfies RequestHandler,
    update: (async (req, res) => {
      res.json({
        data: await service.update(t(req), id(req), validated(req, 'body', customerUpdateSchema)),
      });
    }) satisfies RequestHandler,
    archive: (async (req, res) => {
      await service.archive(t(req), id(req));
      res.status(204).end();
    }) satisfies RequestHandler,
    getKyc: (async (req, res) => {
      res.json({ data: await service.getKyc(t(req), id(req)) });
    }) satisfies RequestHandler,
    saveKyc: (async (req, res) => {
      res.json({
        data: await service.saveKyc(t(req), id(req), validated(req, 'body', kycInputSchema)),
      });
    }) satisfies RequestHandler,
    decideKyc: (async (req, res) => {
      res.json({
        data: await service.decideKyc(t(req), id(req), validated(req, 'body', kycDecisionSchema)),
      });
    }) satisfies RequestHandler,
    revealKyc: (async (req, res) => {
      const data = await service.revealKyc(t(req), id(req));
      res.set('Cache-Control', 'no-store').json({ data });
    }) satisfies RequestHandler,
  };

  const r = Router();
  r.use(noStore);
  r.get(
    '/',
    requirePermission('customer.view'),
    validate({ query: customerListQuerySchema }),
    handlers.list,
  );
  // Before '/:customerId', which would otherwise capture "duplicates".
  r.get(
    '/duplicates',
    requirePermission('customer.view'),
    validate({ query: duplicateQuerySchema }),
    handlers.duplicates,
  );
  r.post(
    '/',
    requirePermission('customer.create'),
    validate({ body: customerInputSchema }),
    handlers.create,
  );
  r.get(
    '/:customerId',
    requirePermission('customer.view'),
    validate({ params: customerParams }),
    handlers.get,
  );
  r.put(
    '/:customerId',
    requirePermission('customer.edit'),
    validate({ params: customerParams, body: customerUpdateSchema }),
    handlers.update,
  );
  r.post(
    '/:customerId/archive',
    requirePermission('customer.edit'),
    validate({ params: customerParams }),
    handlers.archive,
  );
  r.get(
    '/:customerId/kyc',
    requirePermission('customer.view'),
    validate({ params: customerParams }),
    handlers.getKyc,
  );
  r.put(
    '/:customerId/kyc',
    requirePermission('customer.edit'),
    validateKyc({ params: customerParams, body: kycInputSchema }),
    handlers.saveKyc,
  );
  r.post(
    '/:customerId/kyc/decision',
    requirePermission('customer.edit', 'customer.kyc.view'),
    validateKyc({ params: customerParams, body: kycDecisionSchema }),
    handlers.decideKyc,
  );
  r.post(
    '/:customerId/kyc/reveal',
    requirePermission('customer.view', 'customer.kyc.view'),
    validate({ params: customerParams }),
    handlers.revealKyc,
  );
  return r;
}
