import { Router, type RequestHandler } from 'express';
import * as yup from 'yup';
import {
  accountInputSchema,
  accountUpdateSchema,
  journalDraftSchema,
  journalDraftUpdateSchema,
  journalListQuerySchema,
  journalReverseSchema,
  journalVersionSchema,
  ledgerQuerySchema,
  trialBalanceQuerySchema,
  uuidString,
} from '@buildora/shared';
import type { PrismaClient } from '../../database/prisma.js';
import { getTenant } from '../../middlewares/authenticate.js';
import {
  requireAnyScopedPermission,
  requirePermission,
} from '../../middlewares/require-permission.js';
import { validate, validated } from '../../middlewares/validate.js';
import { createAccountsService } from './accounts.service.js';
import { createFiscalYearsService } from './fiscal-years.service.js';
import { createJournalsService } from './journals.service.js';
import { createReportsService } from './reports.service.js';

const accountParams = yup.object({ accountId: uuidString().required() });
const journalParams = yup.object({ journalId: uuidString().required() });
const fiscalYearParams = yup.object({ fiscalYearId: uuidString().required() });

type Req = Parameters<RequestHandler>[0];

/**
 * /organization/finance — the ledger (Phase 6.4): chart of accounts, fiscal years,
 * manual journals and reports. Ledger data is organization-level: permissions are
 * organization-wide (routes that accept any of several keys check them again,
 * organization-wide, in the service).
 */
export function ledgerRoutes(prisma: PrismaClient): Router {
  const accounts = createAccountsService(prisma);
  const years = createFiscalYearsService(prisma);
  const journals = createJournalsService(prisma);
  const reports = createReportsService(prisma);
  const t = getTenant;
  const journalId = (req: Req) => validated(req, 'params', journalParams).journalId;
  const r = Router();

  // ─── Chart of accounts ─────────────────────────────────────────────────────────
  r.get(
    '/accounts',
    requireAnyScopedPermission('finance.journal.view', 'finance.account.manage'),
    (async (req, res) => {
      res.json({ data: await accounts.list(t(req)) });
    }) satisfies RequestHandler,
  );
  r.post(
    '/accounts',
    requirePermission('finance.account.manage'),
    validate({ body: accountInputSchema }),
    (async (req, res) => {
      res
        .status(201)
        .json({ data: await accounts.create(t(req), validated(req, 'body', accountInputSchema)) });
    }) satisfies RequestHandler,
  );
  r.put(
    '/accounts/:accountId',
    requirePermission('finance.account.manage'),
    validate({ params: accountParams, body: accountUpdateSchema }),
    (async (req, res) => {
      res.json({
        data: await accounts.update(
          t(req),
          validated(req, 'params', accountParams).accountId,
          validated(req, 'body', accountUpdateSchema),
        ),
      });
    }) satisfies RequestHandler,
  );

  // ─── Fiscal years ──────────────────────────────────────────────────────────────
  r.get(
    '/fiscal-years',
    requireAnyScopedPermission('finance.journal.view', 'finance.period.close'),
    (async (req, res) => {
      res.json({ data: await years.list(t(req)) });
    }) satisfies RequestHandler,
  );
  r.post(
    '/fiscal-years/:fiscalYearId/close',
    requirePermission('finance.period.close'),
    validate({ params: fiscalYearParams }),
    (async (req, res) => {
      res.json({
        data: await years.close(t(req), validated(req, 'params', fiscalYearParams).fiscalYearId),
      });
    }) satisfies RequestHandler,
  );

  // ─── Journals ──────────────────────────────────────────────────────────────────
  r.get(
    '/journals',
    requirePermission('finance.journal.view'),
    validate({ query: journalListQuerySchema }),
    (async (req, res) => {
      const { items, meta } = await journals.list(
        t(req),
        validated(req, 'query', journalListQuerySchema),
      );
      res.json({ data: items, meta });
    }) satisfies RequestHandler,
  );
  r.post(
    '/journals',
    requirePermission('finance.journal.create'),
    validate({ body: journalDraftSchema }),
    (async (req, res) => {
      res
        .status(201)
        .json({ data: await journals.create(t(req), validated(req, 'body', journalDraftSchema)) });
    }) satisfies RequestHandler,
  );
  r.get(
    '/journals/:journalId',
    requirePermission('finance.journal.view'),
    validate({ params: journalParams }),
    (async (req, res) => {
      res.json({ data: await journals.get(t(req), journalId(req)) });
    }) satisfies RequestHandler,
  );
  r.put(
    '/journals/:journalId',
    requireAnyScopedPermission('finance.journal.create', 'finance.journal.post'),
    validate({ params: journalParams, body: journalDraftUpdateSchema }),
    (async (req, res) => {
      res.json({
        data: await journals.update(
          t(req),
          journalId(req),
          validated(req, 'body', journalDraftUpdateSchema),
        ),
      });
    }) satisfies RequestHandler,
  );
  r.post(
    '/journals/:journalId/post',
    requirePermission('finance.journal.post'),
    validate({ params: journalParams, body: journalVersionSchema }),
    (async (req, res) => {
      res.json({
        data: await journals.post(
          t(req),
          journalId(req),
          validated(req, 'body', journalVersionSchema).version,
        ),
      });
    }) satisfies RequestHandler,
  );
  r.post(
    '/journals/:journalId/reverse',
    requirePermission('finance.journal.reverse'),
    validate({ params: journalParams, body: journalReverseSchema }),
    (async (req, res) => {
      res.json({
        data: await journals.reverse(
          t(req),
          journalId(req),
          validated(req, 'body', journalReverseSchema),
        ),
      });
    }) satisfies RequestHandler,
  );

  // ─── Reports ───────────────────────────────────────────────────────────────────
  r.get(
    '/reports/trial-balance',
    requireAnyScopedPermission('finance.report.view', 'finance.journal.view'),
    validate({ query: trialBalanceQuerySchema }),
    (async (req, res) => {
      res.json({
        data: await reports.trialBalance(t(req), validated(req, 'query', trialBalanceQuerySchema)),
      });
    }) satisfies RequestHandler,
  );
  r.get(
    '/reports/ledger',
    requireAnyScopedPermission('finance.report.view', 'finance.journal.view'),
    validate({ query: ledgerQuerySchema }),
    (async (req, res) => {
      res.json({ data: await reports.ledger(t(req), validated(req, 'query', ledgerQuerySchema)) });
    }) satisfies RequestHandler,
  );
  return r;
}
