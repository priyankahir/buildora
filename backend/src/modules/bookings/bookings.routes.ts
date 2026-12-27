import { Router, type RequestHandler } from 'express';
import * as yup from 'yup';
import {
  bookingAgreementSchema,
  bookingCancelSchema,
  bookingConfirmSchema,
  bookingDecisionSchema,
  bookingHoldSchema,
  bookingListQuerySchema,
  bookingQuoteQuerySchema,
  bookingRegistrationSchema,
  bookingReleaseSchema,
  bookingTransferSchema,
  paymentPlanInputSchema,
  paymentPlanListQuerySchema,
  paymentPlanUpdateSchema,
  uuidString,
} from '@buildora/shared';
import { getTenant } from '../../middlewares/authenticate.js';
import {
  requireAnyScopedPermission,
  requireScopedPermission,
} from '../../middlewares/require-permission.js';
import { validate, validated } from '../../middlewares/validate.js';
import type { BookingsService } from './bookings.service.js';
import type { PaymentPlansService } from './payment-plans.service.js';

const bookingParams = yup.object({ bookingId: uuidString().required() });
const planParams = yup.object({ planId: uuidString().required() });

/**
 * /organization/bookings. Booking permissions may be granted per project: routes use
 * project-scoped guards and the service checks the booking's (or unit's) project, read
 * from the database.
 */
export function bookingsRoutes(service: BookingsService): Router {
  const t = getTenant;
  const id = (req: Parameters<RequestHandler>[0]) =>
    validated(req, 'params', bookingParams).bookingId;
  const r = Router();

  r.get(
    '/',
    requireScopedPermission('booking.view'),
    validate({ query: bookingListQuerySchema }),
    (async (req, res) => {
      const { items, meta } = await service.list(
        t(req),
        validated(req, 'query', bookingListQuerySchema),
      );
      res.json({ data: items, meta });
    }) satisfies RequestHandler,
  );
  r.post(
    '/',
    requireScopedPermission('booking.hold'),
    validate({ body: bookingHoldSchema }),
    (async (req, res) => {
      res
        .status(201)
        .json({ data: await service.hold(t(req), validated(req, 'body', bookingHoldSchema)) });
    }) satisfies RequestHandler,
  );
  r.get(
    '/:bookingId',
    requireScopedPermission('booking.view'),
    validate({ params: bookingParams }),
    (async (req, res) => {
      res.json({ data: await service.get(t(req), id(req)) });
    }) satisfies RequestHandler,
  );
  r.get(
    '/:bookingId/quote',
    requireScopedPermission('booking.confirm'),
    validate({ params: bookingParams, query: bookingQuoteQuerySchema }),
    (async (req, res) => {
      res.json({
        data: await service.quote(
          t(req),
          id(req),
          validated(req, 'query', bookingQuoteQuerySchema),
        ),
      });
    }) satisfies RequestHandler,
  );

  const action = (
    path: string,
    key: Parameters<typeof requireScopedPermission>[0],
    schema: yup.AnyObjectSchema,
    run: (req: Parameters<RequestHandler>[0]) => Promise<unknown>,
  ) =>
    r.post(
      `/:bookingId/${path}`,
      requireScopedPermission(key),
      validate({ params: bookingParams, body: schema }),
      (async (req, res) => {
        res.json({ data: await run(req) });
      }) satisfies RequestHandler,
    );

  action('release', 'booking.hold', bookingReleaseSchema, (req) =>
    service.release(t(req), id(req), validated(req, 'body', bookingReleaseSchema)),
  );
  action('confirm', 'booking.confirm', bookingConfirmSchema, (req) =>
    service.confirm(t(req), id(req), validated(req, 'body', bookingConfirmSchema)),
  );
  action('decision', 'booking.approve', bookingDecisionSchema, (req) =>
    service.decide(t(req), id(req), validated(req, 'body', bookingDecisionSchema)),
  );
  action('agreement', 'booking.confirm', bookingAgreementSchema, (req) =>
    service.recordAgreement(t(req), id(req), validated(req, 'body', bookingAgreementSchema)),
  );
  action('registration', 'booking.confirm', bookingRegistrationSchema, (req) =>
    service.recordRegistration(t(req), id(req), validated(req, 'body', bookingRegistrationSchema)),
  );
  // booking.cancel_registered for REGISTERED bookings is checked by the service.
  action('cancel', 'booking.cancel', bookingCancelSchema, (req) =>
    service.cancel(t(req), id(req), validated(req, 'body', bookingCancelSchema)),
  );
  action('transfer', 'booking.transfer', bookingTransferSchema, (req) =>
    service.transfer(t(req), id(req), validated(req, 'body', bookingTransferSchema)),
  );
  return r;
}

/** /organization/payment-plans: templates (payment_plan.manage), readable by booking staff. */
export function paymentPlansRoutes(service: PaymentPlansService): Router {
  const t = getTenant;
  const r = Router();
  const canRead = () =>
    requireAnyScopedPermission('payment_plan.manage', 'booking.view', 'booking.confirm');

  r.get('/', canRead(), validate({ query: paymentPlanListQuerySchema }), (async (req, res) => {
    res.json({
      data: await service.list(t(req), validated(req, 'query', paymentPlanListQuerySchema)),
    });
  }) satisfies RequestHandler);
  r.post(
    '/',
    requireScopedPermission('payment_plan.manage'),
    validate({ body: paymentPlanInputSchema }),
    (async (req, res) => {
      res.status(201).json({
        data: await service.create(t(req), validated(req, 'body', paymentPlanInputSchema)),
      });
    }) satisfies RequestHandler,
  );
  r.get('/:planId', canRead(), validate({ params: planParams }), (async (req, res) => {
    res.json({ data: await service.get(t(req), validated(req, 'params', planParams).planId) });
  }) satisfies RequestHandler);
  r.put(
    '/:planId',
    requireScopedPermission('payment_plan.manage'),
    validate({ params: planParams, body: paymentPlanUpdateSchema }),
    (async (req, res) => {
      res.json({
        data: await service.update(
          t(req),
          validated(req, 'params', planParams).planId,
          validated(req, 'body', paymentPlanUpdateSchema),
        ),
      });
    }) satisfies RequestHandler,
  );
  return r;
}
