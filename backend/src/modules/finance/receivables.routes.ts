import { Router, type Request, type RequestHandler } from 'express';
import * as yup from 'yup';
import {
  ErrorCode,
  IDEMPOTENCY_KEY_HEADER,
  invoiceCancelSchema,
  invoiceCreateSchema,
  invoiceIssueSchema,
  invoiceListQuerySchema,
  paymentBounceSchema,
  paymentClearSchema,
  paymentListQuerySchema,
  paymentRecordSchema,
  paymentReverseSchema,
  UUID_PATTERN,
  uuidString,
} from '@buildora/shared';
import type { PrismaClient } from '../../database/prisma.js';
import { getTenant } from '../../middlewares/authenticate.js';
import {
  requireAnyScopedPermission,
  requireScopedPermission,
} from '../../middlewares/require-permission.js';
import { validate, validated } from '../../middlewares/validate.js';
import { AppError } from '../../shared/errors/app-error.js';
import { createInvoicesService } from './invoices.service.js';
import { createPaymentsService } from './payments.service.js';
import { createStatementService } from './statement.service.js';

const invoiceParams = yup.object({ invoiceId: uuidString().required() });
const paymentParams = yup.object({ paymentId: uuidString().required() });
const bookingParams = yup.object({ bookingId: uuidString().required() });

/** The Idempotency-Key header (a UUID) that makes recording a payment safe to retry. */
function idempotencyKey(req: Request): string {
  const key = req.get(IDEMPOTENCY_KEY_HEADER)?.trim();
  if (!key || !UUID_PATTERN.test(key)) {
    throw new AppError(ErrorCode.VALIDATION_FAILED, 'Some fields are invalid.', {
      details: [
        { field: IDEMPOTENCY_KEY_HEADER, message: 'Send a UUID in the Idempotency-Key header' },
      ],
    });
  }
  return key.toLowerCase();
}

/**
 * /organization/finance — customer receivables (Phase 6.4): demands, payments,
 * receipts and the booking statement. Finance permissions may be granted per project;
 * the services check the project of the booking (read from the database).
 */
export function receivablesRoutes(prisma: PrismaClient): Router {
  const invoices = createInvoicesService(prisma);
  const payments = createPaymentsService(prisma);
  const statement = createStatementService(prisma);
  const t = getTenant;
  const r = Router();

  // ─── Demands ───────────────────────────────────────────────────────────────
  r.get(
    '/invoices',
    requireScopedPermission('finance.invoice.view'),
    validate({ query: invoiceListQuerySchema }),
    (async (req, res) => {
      const { items, meta } = await invoices.list(
        t(req),
        validated(req, 'query', invoiceListQuerySchema),
      );
      res.json({ data: items, meta });
    }) satisfies RequestHandler,
  );
  r.post(
    '/invoices',
    requireScopedPermission('finance.invoice.create'),
    validate({ body: invoiceCreateSchema }),
    (async (req, res) => {
      res
        .status(201)
        .json({ data: await invoices.create(t(req), validated(req, 'body', invoiceCreateSchema)) });
    }) satisfies RequestHandler,
  );
  r.get(
    '/invoices/:invoiceId',
    requireScopedPermission('finance.invoice.view'),
    validate({ params: invoiceParams }),
    (async (req, res) => {
      res.json({
        data: await invoices.get(t(req), validated(req, 'params', invoiceParams).invoiceId),
      });
    }) satisfies RequestHandler,
  );
  r.post(
    '/invoices/:invoiceId/issue',
    requireScopedPermission('finance.invoice.issue'),
    validate({ params: invoiceParams, body: invoiceIssueSchema }),
    (async (req, res) => {
      res.json({
        data: await invoices.issue(
          t(req),
          validated(req, 'params', invoiceParams).invoiceId,
          validated(req, 'body', invoiceIssueSchema),
        ),
      });
    }) satisfies RequestHandler,
  );
  r.post(
    '/invoices/:invoiceId/cancel',
    requireScopedPermission('finance.invoice.cancel'),
    validate({ params: invoiceParams, body: invoiceCancelSchema }),
    (async (req, res) => {
      res.json({
        data: await invoices.cancel(
          t(req),
          validated(req, 'params', invoiceParams).invoiceId,
          validated(req, 'body', invoiceCancelSchema),
        ),
      });
    }) satisfies RequestHandler,
  );

  // ─── Payments ──────────────────────────────────────────────────────────────
  r.get(
    '/payments',
    requireScopedPermission('finance.payment.view'),
    validate({ query: paymentListQuerySchema }),
    (async (req, res) => {
      const { items, meta } = await payments.list(
        t(req),
        validated(req, 'query', paymentListQuerySchema),
      );
      res.json({ data: items, meta });
    }) satisfies RequestHandler,
  );
  r.post(
    '/payments',
    requireScopedPermission('finance.payment.record'),
    validate({ body: paymentRecordSchema }),
    (async (req, res) => {
      const { payment, created } = await payments.record(
        t(req),
        idempotencyKey(req),
        validated(req, 'body', paymentRecordSchema),
      );
      res.status(created ? 201 : 200).json({ data: payment });
    }) satisfies RequestHandler,
  );
  r.get(
    '/payments/:paymentId',
    requireScopedPermission('finance.payment.view'),
    validate({ params: paymentParams }),
    (async (req, res) => {
      res.json({
        data: await payments.get(t(req), validated(req, 'params', paymentParams).paymentId),
      });
    }) satisfies RequestHandler,
  );
  r.post(
    '/payments/:paymentId/clear',
    requireScopedPermission('finance.payment.record'),
    validate({ params: paymentParams, body: paymentClearSchema }),
    (async (req, res) => {
      res.json({
        data: await payments.clear(
          t(req),
          validated(req, 'params', paymentParams).paymentId,
          validated(req, 'body', paymentClearSchema),
        ),
      });
    }) satisfies RequestHandler,
  );
  r.post(
    '/payments/:paymentId/bounce',
    requireScopedPermission('finance.payment.record'),
    validate({ params: paymentParams, body: paymentBounceSchema }),
    (async (req, res) => {
      res.json({
        data: await payments.bounce(
          t(req),
          validated(req, 'params', paymentParams).paymentId,
          validated(req, 'body', paymentBounceSchema),
        ),
      });
    }) satisfies RequestHandler,
  );
  r.post(
    '/payments/:paymentId/reverse',
    requireScopedPermission('finance.payment.reverse'),
    validate({ params: paymentParams, body: paymentReverseSchema }),
    (async (req, res) => {
      res.json({
        data: await payments.reverse(
          t(req),
          validated(req, 'params', paymentParams).paymentId,
          validated(req, 'body', paymentReverseSchema),
        ),
      });
    }) satisfies RequestHandler,
  );
  // Bank and cash accounts: where money is received, or paid from (Phase 7.5 payables).
  r.get(
    '/deposit-accounts',
    requireAnyScopedPermission(
      'finance.payment.record',
      'finance.vendor_payment.create',
      'finance.vendor_payment.pay',
      'finance.expense.reimburse',
    ),
    (async (req, res) => {
      res.json({ data: await payments.depositAccounts(t(req)) });
    }) satisfies RequestHandler,
  );

  // ─── Booking statement ─────────────────────────────────────────────────────
  r.get(
    '/bookings/:bookingId/statement',
    requireAnyScopedPermission('booking.view', 'finance.invoice.view', 'finance.payment.view'),
    validate({ params: bookingParams }),
    (async (req, res) => {
      res.json({
        data: await statement.forBooking(t(req), validated(req, 'params', bookingParams).bookingId),
      });
    }) satisfies RequestHandler,
  );
  return r;
}
