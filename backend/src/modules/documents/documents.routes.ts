import { Router, type RequestHandler, type Response } from 'express';
import * as yup from 'yup';
import {
  documentListQuerySchema,
  downloadUrlQuerySchema,
  receiptEmailSchema,
  uploadRequestSchema,
  uuidString,
} from '@buildora/shared';
import { getTenant } from '../../middlewares/authenticate.js';
import {
  requireAnyScopedPermission,
  requirePermission,
  requireScopedPermission,
} from '../../middlewares/require-permission.js';
import { validate, validated } from '../../middlewares/validate.js';
import {
  documentParams,
  fileQuery,
  fileTokenParams,
  type createDocumentsController,
} from './documents.controller.js';
import type { PdfDocumentsService, PdfFile } from './pdf-documents.service.js';
import { contentDisposition } from './storage/index.js';

type DocumentsController = ReturnType<typeof createDocumentsController>;

/**
 * /organization/documents — private files (payment proofs, the organization logo, supplier
 * invoice copies on vendor bills, receipts on expense claims). The route guards let in
 * members who could act on SOME file category; the service then applies the exact check of
 * the record the file belongs to (payment project, bill, claim or settings).
 */
export function documentsRoutes(c: DocumentsController): Router {
  const manage = () =>
    requireAnyScopedPermission(
      'finance.payment.record',
      'org.settings.manage',
      'finance.bill.create',
      'finance.expense.create',
    );
  const view = () =>
    requireAnyScopedPermission(
      'finance.payment.view',
      'org.settings.view',
      'finance.bill.view',
      'finance.expense.create',
      'finance.expense.view',
      'finance.expense.approve',
      'finance.expense.reimburse',
    );
  const r = Router();
  r.get('/', view(), validate({ query: documentListQuerySchema }), c.list);
  r.post('/upload-url', manage(), validate({ body: uploadRequestSchema }), c.requestUpload);
  r.put('/:documentId/content', manage(), validate({ params: documentParams }), c.putContent);
  r.post('/:documentId/complete', manage(), validate({ params: documentParams }), c.complete);
  r.get(
    '/:documentId/download-url',
    view(),
    validate({ params: documentParams, query: downloadUrlQuerySchema }),
    c.downloadUrl,
  );
  r.delete('/:documentId', manage(), validate({ params: documentParams }), c.remove);
  return r;
}

/**
 * /api/v1/files/{token} — signed, short-lived download links of the LOCAL storage driver.
 * No session: the HMAC token is the authorisation (issued only after the permission check).
 */
export function fileRoutes(c: DocumentsController): Router {
  const r = Router();
  r.get('/:token', validate({ params: fileTokenParams, query: fileQuery }), c.serveFile);
  return r;
}

const paymentParams = yup.object({ paymentId: uuidString().required() });
const invoiceParams = yup.object({ invoiceId: uuidString().required() });
const bookingParams = yup.object({ bookingId: uuidString().required() });
const orderParams = yup.object({ orderId: uuidString().required() });

function sendPdf(res: Response, file: PdfFile): void {
  res
    .status(200)
    .set({
      'Content-Type': 'application/pdf',
      'Content-Length': String(file.body.length),
      'Content-Disposition': contentDisposition(file.fileName),
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    })
    .end(file.body);
}

/**
 * Generated PDFs, mounted at the tenant root next to the records they belong to.
 * Project-scoped guards here; the service checks the record's own project.
 */
export function pdfRoutes(service: PdfDocumentsService): Router {
  const t = getTenant;
  const r = Router();
  r.get(
    '/finance/payments/:paymentId/receipt.pdf',
    requireScopedPermission('finance.payment.view'),
    validate({ params: paymentParams }),
    (async (req, res) => {
      sendPdf(
        res,
        await service.receipt(t(req), validated(req, 'params', paymentParams).paymentId),
      );
    }) satisfies RequestHandler,
  );
  r.post(
    '/finance/payments/:paymentId/receipt/email',
    requireScopedPermission('finance.receipt.issue'),
    validate({ params: paymentParams, body: receiptEmailSchema }),
    (async (req, res) => {
      await service.emailReceipt(
        t(req),
        validated(req, 'params', paymentParams).paymentId,
        validated(req, 'body', receiptEmailSchema),
      );
      res.status(204).end();
    }) satisfies RequestHandler,
  );
  r.get(
    '/finance/invoices/:invoiceId/demand-letter.pdf',
    requireScopedPermission('finance.invoice.view'),
    validate({ params: invoiceParams }),
    (async (req, res) => {
      sendPdf(
        res,
        await service.demandLetter(t(req), validated(req, 'params', invoiceParams).invoiceId),
      );
    }) satisfies RequestHandler,
  );
  r.get(
    '/bookings/:bookingId/allotment-letter.pdf',
    requireScopedPermission('booking.view'),
    validate({ params: bookingParams }),
    (async (req, res) => {
      sendPdf(
        res,
        await service.allotmentLetter(t(req), validated(req, 'params', bookingParams).bookingId),
      );
    }) satisfies RequestHandler,
  );
  r.get(
    '/procurement/orders/:orderId/purchase-order.pdf',
    requirePermission('procurement.po.view'),
    validate({ params: orderParams }),
    (async (req, res) => {
      sendPdf(
        res,
        await service.purchaseOrder(t(req), validated(req, 'params', orderParams).orderId),
      );
    }) satisfies RequestHandler,
  );
  r.get(
    '/bookings/:bookingId/booking-form.pdf',
    requireScopedPermission('booking.view'),
    validate({ params: bookingParams }),
    (async (req, res) => {
      sendPdf(
        res,
        await service.bookingForm(t(req), validated(req, 'params', bookingParams).bookingId),
      );
    }) satisfies RequestHandler,
  );
  return r;
}
