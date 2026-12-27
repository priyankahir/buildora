import { Router, type Request, type RequestHandler } from 'express';
import * as yup from 'yup';
import {
  customerInputSchema,
  customerListQuerySchema,
  customerUpdateSchema,
  duplicateQuerySchema,
  ErrorCode,
  kycDecisionSchema,
  kycInputSchema,
  uuidString,
  type ApiFieldError,
} from '@buildora/shared';
import { getTenant } from '../../middlewares/authenticate.js';
import { requirePermission } from '../../middlewares/require-permission.js';
import { validate, validated, type RequestSchemas } from '../../middlewares/validate.js';
import { AppError } from '../../shared/errors/app-error.js';
import type { CustomersService } from './customers.service.js';

const customerParams = yup.object({ customerId: uuidString().required() });

/**
 * Messages for identity-number fields that never contain what was submitted. Yup's
 * default type error prints the value ("… but the final value was: […]"), which would
 * send a PAN or Aadhaar number back in the 422 response.
 */
const SAFE_FIELD_MESSAGES: Record<string, string> = {
  pan: 'PAN has 5 letters, 4 digits and 1 letter (e.g. ABCPE1234F)',
  aadhaar: 'Aadhaar has 12 digits',
};

const invalid = (details: ApiFieldError[]) =>
  new AppError(ErrorCode.VALIDATION_FAILED, 'Some fields are invalid.', { details });

function safeIssue(issue: yup.ValidationError): ApiFieldError {
  const field = issue.path ?? '';
  const fixed = SAFE_FIELD_MESSAGES[field];
  if (fixed) return { field, message: fixed };
  // Any other type error would print its value too (e.g. a body that is not an object).
  if (issue.type === 'typeError') {
    return { field, message: field ? 'Invalid value' : 'Invalid request body' };
  }
  return { field, message: issue.message };
}

/**
 * validate() for KYC requests (identity numbers, free-text reason), with the same 422
 * envelope but hardened:
 * - a field sent as an array or object is refused up front: Yup's `trim()` would throw
 *   on it (a 500) and its type error would print the value;
 * - 422 details never contain a submitted value.
 */
function validateKyc(schemas: RequestSchemas): RequestHandler {
  const check = validate(schemas);
  const bodyFields = Object.keys(schemas.body?.fields ?? {});
  return async (req, res, next) => {
    const body: unknown = req.body;
    if (body !== undefined) {
      if (typeof body !== 'object' || body === null || Array.isArray(body)) {
        throw invalid([{ field: '', message: 'Invalid request body' }]);
      }
      const nested = bodyFields.filter((field) => {
        const value: unknown = (body as Record<string, unknown>)[field];
        return typeof value === 'object' && value !== null;
      });
      if (nested.length > 0) {
        throw invalid(
          nested.map((field) => ({
            field,
            message: SAFE_FIELD_MESSAGES[field] ?? 'Invalid value',
          })),
        );
      }
    }
    try {
      await check(req, res, next);
    } catch (err) {
      if (!(err instanceof yup.ValidationError)) throw err;
      throw invalid((err.inner.length > 0 ? err.inner : [err]).map(safeIssue));
    }
  };
}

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
