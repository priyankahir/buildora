import { Router, type Request, type RequestHandler } from 'express';
import * as yup from 'yup';
import {
  uuidString,
  vendorBankAccountInputSchema,
  vendorBankCancelSchema,
  vendorBankDecisionSchema,
  vendorInputSchema,
  vendorListQuerySchema,
  vendorUpdateSchema,
} from '@buildora/shared';
import { getTenant } from '../../middlewares/authenticate.js';
import { requireAnyPermission, requirePermission } from '../../middlewares/require-permission.js';
import { validate, validated } from '../../middlewares/validate.js';
import { validateSensitive } from '../../middlewares/validate-sensitive.js';
import type { VendorsService } from './vendors.service.js';

const vendorParams = yup.object({ vendorId: uuidString().required() });
const bankParams = vendorParams.shape({ bankAccountId: uuidString().required() });

/** An account number must never come back in a 422 response. */
const BANK_SAFE_MESSAGES: Record<string, string> = {
  accountNumber: 'Account number has 9 to 18 digits',
};

/** Responses carry contact and bank details: never store them in caches. */
const noStore: RequestHandler = (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
};

/**
 * /organization/vendors. Vendors belong to the organization: every guard is an
 * organization-wide permission. The route guard lets through anyone holding the supplier
 * OR the contractor permission; the service narrows to the vendor's kinds (vendor-access.ts).
 */
export function vendorsRoutes(service: VendorsService): Router {
  const t = getTenant;
  const id = (req: Request) => validated(req, 'params', vendorParams).vendorId;
  const bank = (req: Request) => validated(req, 'params', bankParams);

  const handlers = {
    list: (async (req, res) => {
      const { items, meta } = await service.list(
        t(req),
        validated(req, 'query', vendorListQuerySchema),
      );
      res.json({ data: items, meta });
    }) satisfies RequestHandler,
    create: (async (req, res) => {
      res
        .status(201)
        .json({ data: await service.create(t(req), validated(req, 'body', vendorInputSchema)) });
    }) satisfies RequestHandler,
    get: (async (req, res) => {
      res.json({ data: await service.get(t(req), id(req)) });
    }) satisfies RequestHandler,
    update: (async (req, res) => {
      res.json({
        data: await service.update(t(req), id(req), validated(req, 'body', vendorUpdateSchema)),
      });
    }) satisfies RequestHandler,
    archive: (async (req, res) => {
      await service.archive(t(req), id(req));
      res.status(204).end();
    }) satisfies RequestHandler,
    requestBank: (async (req, res) => {
      res.status(201).json({
        data: await service.requestBankAccount(
          t(req),
          id(req),
          validated(req, 'body', vendorBankAccountInputSchema),
        ),
      });
    }) satisfies RequestHandler,
    decideBank: (async (req, res) => {
      const p = bank(req);
      res.json({
        data: await service.decideBankAccount(
          t(req),
          p.vendorId,
          p.bankAccountId,
          validated(req, 'body', vendorBankDecisionSchema),
        ),
      });
    }) satisfies RequestHandler,
    cancelBank: (async (req, res) => {
      const p = bank(req);
      res.json({
        data: await service.cancelBankAccount(
          t(req),
          p.vendorId,
          p.bankAccountId,
          validated(req, 'body', vendorBankCancelSchema),
        ),
      });
    }) satisfies RequestHandler,
    revealBank: (async (req, res) => {
      const p = bank(req);
      const data = await service.revealBankAccount(t(req), p.vendorId, p.bankAccountId);
      res.set('Cache-Control', 'no-store').json({ data });
    }) satisfies RequestHandler,
  };

  const view = requireAnyPermission('vendor.view', 'contractor.view');
  const manage = requireAnyPermission('vendor.manage', 'contractor.manage');

  const r = Router();
  r.use(noStore);
  r.get('/', view, validate({ query: vendorListQuerySchema }), handlers.list);
  r.post('/', manage, validate({ body: vendorInputSchema }), handlers.create);
  r.get('/:vendorId', view, validate({ params: vendorParams }), handlers.get);
  r.put(
    '/:vendorId',
    manage,
    validate({ params: vendorParams, body: vendorUpdateSchema }),
    handlers.update,
  );
  r.post('/:vendorId/archive', manage, validate({ params: vendorParams }), handlers.archive);
  r.post(
    '/:vendorId/bank-accounts',
    manage,
    validateSensitive(
      { params: vendorParams, body: vendorBankAccountInputSchema },
      BANK_SAFE_MESSAGES,
    ),
    handlers.requestBank,
  );
  r.post(
    '/:vendorId/bank-accounts/:bankAccountId/decision',
    requirePermission('vendor.bank.approve'),
    validate({ params: bankParams, body: vendorBankDecisionSchema }),
    handlers.decideBank,
  );
  r.post(
    '/:vendorId/bank-accounts/:bankAccountId/cancel',
    manage,
    validate({ params: bankParams, body: vendorBankCancelSchema }),
    handlers.cancelBank,
  );
  r.post(
    '/:vendorId/bank-accounts/:bankAccountId/reveal',
    requirePermission('vendor.bank.approve'),
    validate({ params: bankParams }),
    handlers.revealBank,
  );
  return r;
}
