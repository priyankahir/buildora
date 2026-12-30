import { Router, type Request, type RequestHandler } from 'express';
import * as yup from 'yup';
import {
  directBillInputSchema,
  ErrorCode,
  expenseClaimInputSchema,
  expenseClaimListQuerySchema,
  IDEMPOTENCY_KEY_HEADER,
  payablesListQuerySchema,
  payablesReasonSchema,
  payablesVersionSchema,
  purchaseBillInputSchema,
  reimbursementInputSchema,
  UUID_PATTERN,
  uuidString,
  vendorPaymentInputSchema,
  vendorPaymentPaidSchema,
} from '@buildora/shared';
import { getTenant } from '../../middlewares/authenticate.js';
import { requireAnyPermission, requirePermission } from '../../middlewares/require-permission.js';
import { validate, validated } from '../../middlewares/validate.js';
import { AppError } from '../../shared/errors/app-error.js';
import type { ExpenseClaimsService } from './expense-claims.service.js';
import type { VendorBillsService } from './vendor-bills.service.js';
import type { VendorPaymentsService } from './vendor-payments.service.js';

const idParams = yup.object({ id: uuidString().required() });
const billListQuery = payablesListQuerySchema.shape({ purchaseOrderId: uuidString().optional() });

/** The Idempotency-Key header (a UUID) that makes preparing a payment safe to retry. */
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
 * /organization/payables (Phase 7.5): vendor bills, vendor payments, expense claims.
 * Bills and payments are organization-level finance records (`finance.bill.*`,
 * `finance.vendor_payment.*`). Expense claims: everyone with `finance.expense.create`
 * submits and sees their own; finance sees all (the service filters).
 */
export function payablesRoutes(
  bills: VendorBillsService,
  payments: VendorPaymentsService,
  claims: ExpenseClaimsService,
): Router {
  const t = getTenant;
  const id = (req: Request) => validated(req, 'params', idParams).id;
  const r = Router();

  // ─── Vendor bills ──────────────────────────────────────────────────────────
  r.get(
    '/bills',
    requirePermission('finance.bill.view'),
    validate({ query: billListQuery }),
    (async (req, res) => {
      const { items, meta } = await bills.list(t(req), validated(req, 'query', billListQuery));
      res.json({ data: items, meta });
    }) satisfies RequestHandler,
  );
  r.post(
    '/bills',
    requirePermission('finance.bill.create'),
    validate({ body: purchaseBillInputSchema }),
    (async (req, res) => {
      res.status(201).json({
        data: await bills.createForOrder(t(req), validated(req, 'body', purchaseBillInputSchema)),
      });
    }) satisfies RequestHandler,
  );
  r.post(
    '/bills/direct',
    requirePermission('finance.bill.create'),
    validate({ body: directBillInputSchema }),
    (async (req, res) => {
      res.status(201).json({
        data: await bills.createDirect(t(req), validated(req, 'body', directBillInputSchema)),
      });
    }) satisfies RequestHandler,
  );
  r.get(
    '/bills/:id',
    requirePermission('finance.bill.view'),
    validate({ params: idParams }),
    (async (req, res) => {
      res.json({ data: await bills.get(t(req), id(req)) });
    }) satisfies RequestHandler,
  );
  r.post(
    '/bills/:id/withdraw',
    requirePermission('finance.bill.create'),
    validate({ params: idParams, body: payablesVersionSchema }),
    (async (req, res) => {
      res.json({
        data: await bills.withdraw(t(req), id(req), validated(req, 'body', payablesVersionSchema)),
      });
    }) satisfies RequestHandler,
  );
  r.post(
    '/bills/:id/cancel',
    requirePermission('finance.bill.cancel'),
    validate({ params: idParams, body: payablesReasonSchema }),
    (async (req, res) => {
      res.json({
        data: await bills.cancel(t(req), id(req), validated(req, 'body', payablesReasonSchema)),
      });
    }) satisfies RequestHandler,
  );

  // ─── Vendor payments ───────────────────────────────────────────────────────
  r.get(
    '/payments',
    requirePermission('finance.vendor_payment.view'),
    validate({ query: payablesListQuerySchema }),
    (async (req, res) => {
      const { items, meta } = await payments.list(
        t(req),
        validated(req, 'query', payablesListQuerySchema),
      );
      res.json({ data: items, meta });
    }) satisfies RequestHandler,
  );
  r.post(
    '/payments',
    requirePermission('finance.vendor_payment.create'),
    validate({ body: vendorPaymentInputSchema }),
    (async (req, res) => {
      const { payment, created } = await payments.create(
        t(req),
        idempotencyKey(req),
        validated(req, 'body', vendorPaymentInputSchema),
      );
      res.status(created ? 201 : 200).json({ data: payment });
    }) satisfies RequestHandler,
  );
  r.get(
    '/payments/:id',
    requirePermission('finance.vendor_payment.view'),
    validate({ params: idParams }),
    (async (req, res) => {
      res.json({ data: await payments.get(t(req), id(req)) });
    }) satisfies RequestHandler,
  );
  r.post(
    '/payments/:id/withdraw',
    requirePermission('finance.vendor_payment.create'),
    validate({ params: idParams, body: payablesVersionSchema }),
    (async (req, res) => {
      res.json({
        data: await payments.withdraw(
          t(req),
          id(req),
          validated(req, 'body', payablesVersionSchema),
        ),
      });
    }) satisfies RequestHandler,
  );
  r.post(
    '/payments/:id/cancel',
    requirePermission('finance.vendor_payment.pay'),
    validate({ params: idParams, body: payablesReasonSchema }),
    (async (req, res) => {
      res.json({
        data: await payments.cancel(t(req), id(req), validated(req, 'body', payablesReasonSchema)),
      });
    }) satisfies RequestHandler,
  );
  r.post(
    '/payments/:id/paid',
    requirePermission('finance.vendor_payment.pay'),
    validate({ params: idParams, body: vendorPaymentPaidSchema }),
    (async (req, res) => {
      res.json({
        data: await payments.markPaid(
          t(req),
          id(req),
          validated(req, 'body', vendorPaymentPaidSchema),
        ),
      });
    }) satisfies RequestHandler,
  );
  r.post(
    '/payments/:id/reverse',
    requirePermission('finance.vendor_payment.reverse'),
    validate({ params: idParams, body: payablesReasonSchema }),
    (async (req, res) => {
      res.json({
        data: await payments.reverse(t(req), id(req), validated(req, 'body', payablesReasonSchema)),
      });
    }) satisfies RequestHandler,
  );

  // ─── Expense claims ────────────────────────────────────────────────────────
  const seeClaims = requireAnyPermission(
    'finance.expense.create',
    'finance.expense.view',
    'finance.expense.approve',
    'finance.expense.reimburse',
  );
  r.get('/claims', seeClaims, validate({ query: expenseClaimListQuerySchema }), (async (
    req,
    res,
  ) => {
    const { items, meta } = await claims.list(
      t(req),
      validated(req, 'query', expenseClaimListQuerySchema),
    );
    res.json({ data: items, meta });
  }) satisfies RequestHandler);
  r.post(
    '/claims',
    requirePermission('finance.expense.create'),
    validate({ body: expenseClaimInputSchema }),
    (async (req, res) => {
      res.status(201).json({
        data: await claims.create(t(req), validated(req, 'body', expenseClaimInputSchema)),
      });
    }) satisfies RequestHandler,
  );
  r.get('/claims/:id', seeClaims, validate({ params: idParams }), (async (req, res) => {
    res.json({ data: await claims.get(t(req), id(req)) });
  }) satisfies RequestHandler);
  r.post(
    '/claims/:id/withdraw',
    requirePermission('finance.expense.create'),
    validate({ params: idParams, body: payablesVersionSchema }),
    (async (req, res) => {
      res.json({
        data: await claims.withdraw(t(req), id(req), validated(req, 'body', payablesVersionSchema)),
      });
    }) satisfies RequestHandler,
  );
  r.post(
    '/claims/:id/reimburse',
    requirePermission('finance.expense.reimburse'),
    validate({ params: idParams, body: reimbursementInputSchema }),
    (async (req, res) => {
      res.json({
        data: await claims.reimburse(
          t(req),
          id(req),
          validated(req, 'body', reimbursementInputSchema),
        ),
      });
    }) satisfies RequestHandler,
  );

  return r;
}
