import {
  ErrorCode,
  type BookingAgreementInput,
  type BookingCancelInput,
  type BookingConfirmInput,
  type BookingDecisionInput,
  type BookingDto,
  type BookingHoldInput,
  type BookingListQuery,
  type BookingQuoteDto,
  type BookingQuoteQuery,
  type BookingRegistrationInput,
  type BookingReleaseInput,
  type BookingStatus,
  type BookingSummaryDto,
  type BookingTransferInput,
  type CursorPageMeta,
} from '@buildora/shared';
import { Prisma, type PrismaClient } from '../../database/prisma.js';
import { withTenant, type TenantTx } from '../../database/tenant.js';
import { AppError, NotFoundError } from '../../shared/errors/app-error.js';
import { uuidv7 } from '../../shared/ids.js';
import { toCursorPage } from '../../shared/pagination.js';
import type { TenantContext } from '../../types/context.js';
import { writeAudit, type AuditFields } from '../audit/audit.writer.js';
import { hasProjectPermission, projectsWith } from '../authz/project-access.js';
import { resolveTimeZone } from '../crm/crm-time.js';
import { assertNoOpenDemands, postBookingCancellation } from '../finance/booking-finance.js';
import { versionConflict } from '../projects/projects.service.js';
import { formatSequence, nextSequenceValue } from '../sequences/document-sequence.js';
import {
  addEvent,
  assertBookingPermission,
  bookingLabel,
  bookingProjectsWhere,
  bookingSelect,
  bookingSummarySelect,
  expireDueHolds,
  invalidField,
  invalidState,
  loadUnit,
  lockBooking,
  lockUnitRow,
  money,
  readBooking,
  setUnitStatus,
  toBookingDto,
  toBookingSummaryDto,
  unitNotAvailable,
  wrongStatus,
  type BookingRow,
  type UnitForBooking,
} from './booking-common.js';
import { markLeadWon, reopenLeadAfterCancellation } from './booking-lead.js';
import {
  buildSchedule,
  DiscountTooLargeError,
  priceBooking,
  todayIn,
  type BookingPrice,
  type PriceLineInput,
} from './booking-pricing.js';

export const BOOKING_SEQUENCE_KEY = 'booking';
export const BOOKING_NUMBER_PREFIX = 'BKG';

const D = (v: string | number | Prisma.Decimal) => new Prisma.Decimal(v);

async function loadSettings(tx: TenantTx, organizationId: string) {
  const s = await tx.organizationSettings.findFirst({
    where: { organizationId },
    select: { reservationHoldMinutes: true, bookingRequiresApproval: true, timeZone: true },
  });
  return {
    holdMinutes: s?.reservationHoldMinutes ?? 1440,
    requiresApproval: s?.bookingRequiresApproval ?? false,
    timeZone: resolveTimeZone(s?.timeZone),
  };
}

/** Price lines of a unit as it is NOW: base price first, then its charges. */
function unitPriceLines(unit: UnitForBooking): PriceLineInput[] {
  return [
    {
      componentType: 'BASE',
      label: 'Base price',
      amount: unit.basePrice,
      gstRate: unit.baseGstRate,
    },
    ...unit.charges.map((c) => ({
      componentType: c.chargeType,
      label: c.label,
      amount: c.amount,
      gstRate: c.gstRate,
    })),
  ];
}

/** Largest NUMERIC(18,2) value. */
const MAX_AMOUNT = D('9999999999999999.99');

function priceOrFail(unit: UnitForBooking, discount: string): BookingPrice {
  let price: BookingPrice;
  try {
    price = priceBooking(unitPriceLines(unit), D(discount));
  } catch (err) {
    if (err instanceof DiscountTooLargeError) {
      throw invalidField('discountAmount', 'The discount cannot exceed the base price');
    }
    throw err;
  }
  // Amounts are NUMERIC(18,2): a total beyond that is a pricing mistake, not a 500.
  if (price.agreementValue.greaterThan(MAX_AMOUNT) || price.listPrice.greaterThan(MAX_AMOUNT)) {
    throw invalidState("The unit price is too large to book. Check the unit's price.");
  }
  return price;
}

/**
 * Why a confirmation must wait for approval (empty = confirm now). The internal floor
 * price itself is never revealed in the reason.
 */
function approvalReasons(
  ctx: TenantContext,
  projectId: string,
  requiresApproval: boolean,
  price: BookingPrice,
  floorPrice: Prisma.Decimal | null,
): string[] {
  const reasons: string[] = [];
  if (requiresApproval) reasons.push('Your organization requires approval for every booking.');
  const mayDiscount = hasProjectPermission(ctx, projectId, 'booking.discount.approve');
  if (!mayDiscount && price.discountAmount.greaterThan(0)) {
    reasons.push('A discount needs approval.');
  }
  if (!mayDiscount && floorPrice && price.netBasePrice.lessThan(floorPrice)) {
    if (hasProjectPermission(ctx, projectId, 'property.pricing.view')) {
      reasons.push('The price is below the minimum price for this unit.');
    } else if (reasons.length === 0) {
      // Members who may not see the floor price must not learn it by trying discounts in
      // the quote: below the floor adds a reason only when no other reason exists, and a
      // generic one (the outcome — approval — is the same either way).
      reasons.push('This price needs approval.');
    }
  }
  return reasons;
}

/** Active plan usable in the booking's project, with its instalments. */
async function loadPlan(tx: TenantTx, ctx: TenantContext, planId: string, projectId: string) {
  const plan = await tx.paymentPlan.findFirst({
    where: { id: planId, organizationId: ctx.organizationId },
    select: {
      id: true,
      name: true,
      projectId: true,
      isActive: true,
      milestones: {
        select: { label: true, percentage: true, trigger: true, daysAfter: true },
        orderBy: { sortOrder: 'asc' },
      },
    },
  });
  if (!plan || (plan.projectId !== null && plan.projectId !== projectId)) {
    throw invalidField('paymentPlanId', 'Choose a payment plan for this project');
  }
  if (!plan.isActive) throw invalidField('paymentPlanId', 'This payment plan is no longer in use');
  return plan;
}

/** A customer a booking may be made for: exists here and is not archived. */
async function loadActiveCustomer(
  tx: TenantTx,
  ctx: TenantContext,
  customerId: string,
  field: string,
) {
  // FOR SHARE: conflicts with the row lock that archiving takes, so a customer cannot be
  // archived between this check and the booking commit (archive counts live bookings
  // under that lock; lock order unit → booking → customer → lead).
  await tx.$queryRaw`SELECT id FROM customers
                     WHERE id = ${customerId}::uuid AND organization_id = ${ctx.organizationId}::uuid
                     FOR SHARE`;
  const customer = await tx.customer.findFirst({
    where: { id: customerId, organizationId: ctx.organizationId },
    select: { id: true, customerCode: true, fullName: true, archivedAt: true },
  });
  if (!customer) throw invalidField(field, 'Choose an existing customer');
  if (customer.archivedAt) throw invalidField(field, 'This customer is archived');
  return customer;
}

/**
 * Choosing customers for a booking needs customer.view organization-wide OR in the
 * booking's project (a salesperson granted Sales Executive for one project only).
 */
function assertCustomerAccess(ctx: TenantContext, projectId: string): void {
  if (!hasProjectPermission(ctx, projectId, 'customer.view')) {
    throw new AppError(
      ErrorCode.FORBIDDEN,
      'You need access to customers to make or change a booking for one.',
    );
  }
}

function assertProjectOpen(unit: UnitForBooking): void {
  if (unit.building.project.archivedAt) {
    throw invalidState('This project is archived; its units cannot be booked or changed.');
  }
}

function assertVersion(booking: { version: number }, version: number): void {
  if (booking.version !== version) throw versionConflict();
}

/** A date entered for a document: not in the future (organization calendar). */
function assertNotFuture(field: string, date: string, timeZone: string): void {
  if (date > todayIn(timeZone)) throw invalidField(field, 'Cannot be in the future');
}

/** Duplicate live booking caught by the database index (any path that skipped the lock). */
function isLiveBookingConflict(err: unknown): boolean {
  return (
    (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') ||
    (err instanceof Error && err.message.includes('bookings_one_live_per_unit'))
  );
}

function priceAuditFields(price: BookingPrice): AuditFields {
  return {
    listPrice: price.listPrice.toFixed(2),
    discountAmount: price.discountAmount.toFixed(2),
    gstAmount: price.gstAmount.toFixed(2),
    agreementValue: price.agreementValue.toFixed(2),
  };
}

export function createBookingsService(prisma: PrismaClient) {
  async function finish(tx: TenantTx, ctx: TenantContext, bookingId: string): Promise<BookingDto> {
    return toBookingDto(await readBooking(tx, bookingId), ctx);
  }

  /**
   * CONFIRMED: dates of the schedule counted from today, unit BOOKED, lead WON.
   * Shared by direct confirmation and approval. The caller holds the unit lock.
   */
  async function completeConfirmation(
    tx: TenantTx,
    ctx: TenantContext,
    booking: BookingRow,
    fromStatus: BookingStatus,
    timeZone: string,
    decided: boolean,
  ): Promise<void> {
    const now = new Date();
    const today = todayIn(timeZone);
    await tx.booking.update({
      where: { id: booking.id },
      data: {
        status: 'CONFIRMED',
        confirmedAt: now,
        holdExpiresAt: null,
        ...(decided ? { decidedByMemberId: ctx.memberId, decidedAt: now } : {}),
        version: { increment: 1 },
      },
      select: { id: true },
    });
    // Instalment dates count from the day the sale is confirmed.
    const rows = await tx.bookingScheduleItem.findMany({
      where: { organizationId: ctx.organizationId, bookingId: booking.id },
      select: { id: true, trigger: true, daysAfter: true },
    });
    for (const row of rows) {
      if (row.trigger === 'ON_STAGE') continue;
      const due = new Date(`${today}T00:00:00.000Z`);
      due.setUTCDate(
        due.getUTCDate() + (row.trigger === 'DAYS_AFTER_BOOKING' ? (row.daysAfter ?? 0) : 0),
      );
      await tx.bookingScheduleItem.update({
        where: { id: row.id },
        data: { dueDate: due },
        select: { id: true },
      });
    }
    await setUnitStatus(tx, ctx, booking.unitId, 'BOOKED');
    if (booking.leadId) await markLeadWon(tx, ctx, booking.leadId, booking.bookingNumber);
    await addEvent(
      tx,
      ctx.organizationId,
      ctx.memberId,
      booking.id,
      fromStatus,
      'CONFIRMED',
      decided ? 'Approved' : null,
    );
  }

  /** Close a booking that never became a sale (released hold, rejected approval). */
  async function closeUnsold(
    tx: TenantTx,
    ctx: TenantContext,
    booking: BookingRow,
    note: string | null,
    extra: Prisma.BookingUpdateInput = {},
  ): Promise<void> {
    await tx.booking.update({
      where: { id: booking.id },
      data: {
        ...extra,
        status: 'CANCELLED',
        holdExpiresAt: null,
        closedAt: new Date(),
        version: { increment: 1 },
      },
      select: { id: true },
    });
    await tx.bookingScheduleItem.updateMany({
      where: { organizationId: ctx.organizationId, bookingId: booking.id },
      data: { status: 'CANCELLED' },
    });
    await setUnitStatus(tx, ctx, booking.unitId, 'AVAILABLE');
    await addEvent(
      tx,
      ctx.organizationId,
      ctx.memberId,
      booking.id,
      booking.status,
      'CANCELLED',
      note,
    );
  }

  return {
    /** Newest first; bookings of projects where the member may view bookings. */
    async list(
      ctx: TenantContext,
      query: BookingListQuery,
    ): Promise<{ items: BookingSummaryDto[]; meta: CursorPageMeta }> {
      return withTenant(prisma, ctx, async (tx) => {
        await expireDueHolds(tx, ctx.organizationId, {
          projectIds: projectsWith(ctx, 'booking.view'),
          ...(query.unitId ? { unitIds: [query.unitId] } : {}),
        });
        const q = query.q;
        const rows = await tx.booking.findMany({
          where: {
            organizationId: ctx.organizationId,
            AND: [
              bookingProjectsWhere(ctx),
              query.projectId ? { projectId: query.projectId } : {},
              query.status?.length ? { status: { in: query.status } } : {},
              query.customerId ? { customerId: query.customerId } : {},
              query.unitId ? { unitId: query.unitId } : {},
              q
                ? {
                    OR: [
                      { bookingNumber: { contains: q, mode: 'insensitive' } },
                      { customer: { fullName: { contains: q, mode: 'insensitive' } } },
                      { customer: { customerCode: { contains: q, mode: 'insensitive' } } },
                      { unit: { unitNumber: { contains: q, mode: 'insensitive' } } },
                    ],
                  }
                : {},
              query.cursor ? { id: { lt: query.cursor } } : {},
            ],
          },
          select: bookingSummarySelect,
          orderBy: { id: 'desc' },
          take: query.pageSize + 1,
        });
        const page = toCursorPage(rows, query);
        return { items: page.items.map(toBookingSummaryDto), meta: page.meta };
      });
    },

    async get(ctx: TenantContext, bookingId: string): Promise<BookingDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const ref = await tx.booking.findFirst({
          where: { id: bookingId, organizationId: ctx.organizationId },
          select: { projectId: true, unitId: true },
        });
        if (!ref) throw new NotFoundError('Booking not found.');
        assertBookingPermission(ctx, ref.projectId, 'booking.view');
        await expireDueHolds(tx, ctx.organizationId, { unitIds: [ref.unitId] });
        return finish(tx, ctx, bookingId);
      });
    },

    /**
     * Put a temporary hold on an AVAILABLE unit for a customer (docs/DATABASE_SCHEMA.md
     * §8): unit row lock → lazy expiry → availability check → insert (the partial unique
     * index is the final guard) → unit ON_HOLD. Needs booking.hold in the unit's project.
     */
    async hold(ctx: TenantContext, input: BookingHoldInput): Promise<BookingDto> {
      try {
        return await withTenant(prisma, ctx, async (tx) => {
          await lockUnitRow(tx, ctx, input.unitId);
          const before = await loadUnit(tx, ctx, input.unitId);
          if (
            !before ||
            !(
              hasProjectPermission(ctx, before.projectId, 'booking.hold') ||
              hasProjectPermission(ctx, before.projectId, 'booking.view') ||
              hasProjectPermission(ctx, before.projectId, 'property.view')
            )
          ) {
            throw new NotFoundError('Unit not found.');
          }
          assertBookingPermission(ctx, before.projectId, 'booking.hold', 'Unit not found.');
          assertCustomerAccess(ctx, before.projectId);
          assertProjectOpen(before);
          await expireDueHolds(tx, ctx.organizationId, { unitIds: [before.id] });
          const unit = (await loadUnit(tx, ctx, before.id)) ?? before;
          if (unit.status !== 'AVAILABLE') {
            throw unitNotAvailable(
              unit.status === 'ON_HOLD' || unit.status === 'BOOKED' || unit.status === 'SOLD'
                ? 'This unit is already on hold or booked.'
                : 'This unit is not for sale right now.',
            );
          }
          const customer = await loadActiveCustomer(tx, ctx, input.customerId, 'customerId');
          if (input.leadId) {
            const lead = await tx.lead.findFirst({
              where: { id: input.leadId, organizationId: ctx.organizationId, deletedAt: null },
              select: { customerId: true, status: true },
            });
            if (!lead || lead.customerId !== customer.id) {
              throw invalidField('leadId', 'Choose a lead converted to this customer');
            }
            if (lead.status === 'WON') throw invalidField('leadId', 'This lead is already won');
          }
          let salesMemberId = ctx.memberId;
          if (input.salesMemberId && input.salesMemberId !== ctx.memberId) {
            const member = await tx.organizationMember.findFirst({
              where: {
                id: input.salesMemberId,
                organizationId: ctx.organizationId,
                status: 'ACTIVE',
              },
              select: { id: true },
            });
            if (!member) throw invalidField('salesMemberId', 'Choose an active member');
            salesMemberId = member.id;
          }

          const settings = await loadSettings(tx, ctx.organizationId);
          const holdExpiresAt = new Date(Date.now() + settings.holdMinutes * 60_000);
          const number = await nextSequenceValue(tx, ctx.organizationId, BOOKING_SEQUENCE_KEY);
          const id = uuidv7();
          await tx.booking.create({
            data: {
              id,
              organizationId: ctx.organizationId,
              projectId: unit.projectId,
              unitId: unit.id,
              customerId: customer.id,
              bookingNumber: formatSequence(BOOKING_NUMBER_PREFIX, number),
              status: 'ON_HOLD',
              holdExpiresAt,
              leadId: input.leadId,
              salesMemberId,
              heldByMemberId: ctx.memberId,
              notes: input.notes,
            },
            select: { id: true },
          });
          await setUnitStatus(tx, ctx, unit.id, 'ON_HOLD');
          await addEvent(tx, ctx.organizationId, ctx.memberId, id, null, 'ON_HOLD', null);
          const row = await readBooking(tx, id);
          await writeAudit(tx, ctx, {
            action: 'booking.held',
            entityType: 'booking',
            entityId: id,
            entityLabel: bookingLabel(row),
            after: {
              customer: `${customer.customerCode} ${customer.fullName}`,
              unit: `${unit.building.name} ${unit.unitNumber}`,
              holdExpiresAt: holdExpiresAt.toISOString(),
            },
          });
          return toBookingDto(row, ctx);
        });
      } catch (err) {
        if (isLiveBookingConflict(err))
          throw unitNotAvailable('This unit is already on hold or booked.');
        throw err;
      }
    },

    /** Give a hold back without selling (booking.hold). */
    async release(
      ctx: TenantContext,
      bookingId: string,
      input: BookingReleaseInput,
    ): Promise<BookingDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const { booking } = await lockBooking(tx, ctx, bookingId, 'booking.hold');
        if (booking.status !== 'ON_HOLD') throw wrongStatus(booking.status, 'released');
        assertVersion(booking, input.version);
        await closeUnsold(tx, ctx, booking, input.reason ?? 'Hold released');
        await writeAudit(tx, ctx, {
          action: 'booking.released',
          entityType: 'booking',
          entityId: booking.id,
          entityLabel: bookingLabel(booking),
          before: { status: 'ON_HOLD' },
          after: { status: 'CANCELLED', reason: input.reason },
        });
        return finish(tx, ctx, booking.id);
      });
    },

    /** Price and schedule preview for the confirm screen (nothing is written). */
    async quote(
      ctx: TenantContext,
      bookingId: string,
      query: BookingQuoteQuery,
    ): Promise<BookingQuoteDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const booking = await tx.booking.findFirst({
          where: { id: bookingId, organizationId: ctx.organizationId },
          select: { projectId: true, unitId: true },
        });
        if (!booking) throw new NotFoundError('Booking not found.');
        assertBookingPermission(ctx, booking.projectId, 'booking.confirm');
        const unit = await loadUnit(tx, ctx, booking.unitId);
        if (!unit) throw new NotFoundError('Booking not found.');
        const settings = await loadSettings(tx, ctx.organizationId);
        const price = priceOrFail(unit, query.discountAmount);
        const plan = query.paymentPlanId
          ? await loadPlan(tx, ctx, query.paymentPlanId, booking.projectId)
          : null;
        const schedule = plan
          ? buildSchedule(plan.milestones, price, todayIn(settings.timeZone))
          : [];
        return {
          components: price.components.map((c) => ({
            componentType: c.componentType,
            label: c.label,
            amount: c.amount.toFixed(2),
            discountAmount: c.discountAmount.toFixed(2),
            gstRate: c.gstRate.toFixed(2),
            gstAmount: c.gstAmount.toFixed(2),
          })),
          listPrice: price.listPrice.toFixed(2),
          discountAmount: price.discountAmount.toFixed(2),
          gstAmount: price.gstAmount.toFixed(2),
          agreementValue: price.agreementValue.toFixed(2),
          schedule: schedule.map((s) => ({
            label: s.label,
            percentage: s.percentage.toFixed(4).replace(/\.?0+$/, ''),
            trigger: s.trigger,
            daysAfter: s.daysAfter,
            dueDate: s.dueDate,
            amount: s.amount.toFixed(2),
            gstAmount: s.gstAmount.toFixed(2),
            total: s.amount.plus(s.gstAmount).toFixed(2),
          })),
          approvalReasons: approvalReasons(
            ctx,
            booking.projectId,
            settings.requiresApproval,
            price,
            unit.floorPrice,
          ),
        };
      });
    },

    /**
     * Confirm a hold (booking.confirm): the price is frozen from the unit as it is now,
     * the schedule copied from the plan, co-applicants recorded. Without a reason for
     * approval the booking is CONFIRMED at once (unit BOOKED, lead WON); otherwise it
     * waits in PENDING_APPROVAL with the unit still held.
     */
    async confirm(
      ctx: TenantContext,
      bookingId: string,
      input: BookingConfirmInput,
    ): Promise<BookingDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const { booking, unit } = await lockBooking(tx, ctx, bookingId, 'booking.confirm');
        assertCustomerAccess(ctx, booking.projectId);
        if (booking.status !== 'ON_HOLD') throw wrongStatus(booking.status, 'confirmed');
        if (booking.holdExpiresAt && booking.holdExpiresAt <= new Date()) {
          throw new AppError(
            ErrorCode.HOLD_EXPIRED,
            'The hold on this unit has run out. Hold it again.',
          );
        }
        assertVersion(booking, input.version);
        assertProjectOpen(unit);
        await loadActiveCustomer(tx, ctx, booking.customerId, 'customerId');

        const discount = D(input.discountAmount);
        if (discount.greaterThan(0) && !input.discountReason) {
          throw invalidField('discountReason', 'Give a reason for the discount');
        }
        const price = priceOrFail(unit, input.discountAmount);
        if (input.bookingAmount && D(input.bookingAmount).greaterThan(price.agreementValue)) {
          throw invalidField('bookingAmount', 'Cannot be more than the agreement value');
        }
        const plan = await loadPlan(tx, ctx, input.paymentPlanId, booking.projectId);
        const settings = await loadSettings(tx, ctx.organizationId);
        const reasons = approvalReasons(
          ctx,
          booking.projectId,
          settings.requiresApproval,
          price,
          unit.floorPrice,
        );

        // Co-applicants: distinct, not the primary applicant, active customers.
        const seen = new Set<string>([booking.customerId]);
        for (const [index, a] of input.coApplicants.entries()) {
          if (seen.has(a.customerId)) {
            throw invalidField(`coApplicants[${index}].customerId`, 'Each applicant only once');
          }
          seen.add(a.customerId);
          await loadActiveCustomer(tx, ctx, a.customerId, `coApplicants[${index}].customerId`);
        }

        const now = new Date();
        const updated = await tx.booking.updateMany({
          where: { id: booking.id, organizationId: ctx.organizationId, version: input.version },
          data: {
            listPrice: price.listPrice,
            discountAmount: price.discountAmount,
            discountReason: discount.greaterThan(0) ? input.discountReason : null,
            gstAmount: price.gstAmount,
            agreementValue: price.agreementValue,
            bookingAmount: input.bookingAmount ? D(input.bookingAmount) : null,
            bookingAmountReference: input.bookingAmountReference,
            paymentPlanId: plan.id,
            paymentPlanName: plan.name,
            channelPartnerName: input.channelPartnerName,
            confirmationRequestedAt: now,
            ...(reasons.length > 0 ? { status: 'PENDING_APPROVAL', holdExpiresAt: null } : {}),
            version: { increment: 1 },
          },
        });
        if (updated.count === 0) throw versionConflict();
        await tx.bookingPriceComponent.createMany({
          data: price.components.map((c) => ({
            id: uuidv7(),
            organizationId: ctx.organizationId,
            bookingId: booking.id,
            componentType: c.componentType,
            label: c.label,
            amount: c.amount,
            discountAmount: c.discountAmount,
            gstRate: c.gstRate,
            gstAmount: c.gstAmount,
            sortOrder: c.sortOrder,
          })),
        });
        if (input.coApplicants.length > 0) {
          await tx.bookingApplicant.createMany({
            data: input.coApplicants.map((a, index) => ({
              id: uuidv7(),
              organizationId: ctx.organizationId,
              bookingId: booking.id,
              customerId: a.customerId,
              position: index + 2,
              relation: a.relation,
            })),
          });
        }
        await tx.bookingScheduleItem.createMany({
          data: buildSchedule(plan.milestones, price, todayIn(settings.timeZone)).map((s) => ({
            id: uuidv7(),
            organizationId: ctx.organizationId,
            bookingId: booking.id,
            sortOrder: s.sortOrder,
            label: s.label,
            percentage: s.percentage,
            trigger: s.trigger,
            daysAfter: s.daysAfter,
            dueDate: s.dueDate ? new Date(`${s.dueDate}T00:00:00.000Z`) : null,
            amount: s.amount,
            gstAmount: s.gstAmount,
          })),
        });

        const audit = {
          entityType: 'booking',
          entityId: booking.id,
          entityLabel: bookingLabel(booking),
          before: { status: 'ON_HOLD' },
        } as const;
        if (reasons.length > 0) {
          await addEvent(
            tx,
            ctx.organizationId,
            ctx.memberId,
            booking.id,
            'ON_HOLD',
            'PENDING_APPROVAL',
            reasons.join(' '),
          );
          await writeAudit(tx, ctx, {
            ...audit,
            action: 'booking.confirmation_requested',
            after: {
              status: 'PENDING_APPROVAL',
              ...priceAuditFields(price),
              plan: plan.name,
              reasons,
            },
          });
        } else {
          const fresh = await readBooking(tx, booking.id);
          await completeConfirmation(tx, ctx, fresh, 'ON_HOLD', settings.timeZone, false);
          await writeAudit(tx, ctx, {
            ...audit,
            action: 'booking.confirmed',
            after: { status: 'CONFIRMED', ...priceAuditFields(price), plan: plan.name },
          });
        }
        return finish(tx, ctx, booking.id);
      });
    },

    /**
     * Approve or reject a booking waiting for approval (booking.approve; a discount or a
     * price below the minimum also needs booking.discount.approve). Someone other than
     * the member who sent it for approval must decide.
     */
    async decide(
      ctx: TenantContext,
      bookingId: string,
      input: BookingDecisionInput,
    ): Promise<BookingDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const { booking, unit } = await lockBooking(tx, ctx, bookingId, 'booking.approve');
        if (booking.status !== 'PENDING_APPROVAL')
          throw wrongStatus(booking.status, 'approved or rejected');
        assertVersion(booking, input.version);
        const requester = [...booking.events]
          .reverse()
          .find((e) => e.toStatus === 'PENDING_APPROVAL');
        if (requester?.actorMemberId === ctx.memberId) {
          throw new AppError(
            ErrorCode.FORBIDDEN,
            'Someone else must approve a booking you sent for approval.',
          );
        }
        const audit = {
          entityType: 'booking',
          entityId: booking.id,
          entityLabel: bookingLabel(booking),
        } as const;

        if (input.decision === 'REJECTED') {
          if (!input.reason) throw invalidField('reason', 'Give a reason for rejecting');
          await closeUnsold(tx, ctx, booking, `Rejected: ${input.reason}`, {
            decidedBy: {
              connect: {
                organizationId_id: { organizationId: ctx.organizationId, id: ctx.memberId },
              },
            },
            decidedAt: new Date(),
          });
          await writeAudit(tx, ctx, {
            ...audit,
            action: 'booking.rejected',
            before: { status: 'PENDING_APPROVAL' },
            after: { status: 'CANCELLED', reason: input.reason },
          });
          return finish(tx, ctx, booking.id);
        }

        const listPrice = booking.listPrice ?? D(0);
        const base = booking.priceComponents.find((c) => c.componentType === 'BASE');
        const netBase = base ? base.amount.minus(base.discountAmount) : listPrice;
        const needsDiscountRight =
          booking.discountAmount.greaterThan(0) ||
          (unit.floorPrice !== null && netBase.lessThan(unit.floorPrice));
        if (
          needsDiscountRight &&
          !hasProjectPermission(ctx, booking.projectId, 'booking.discount.approve')
        ) {
          throw new AppError(
            ErrorCode.FORBIDDEN,
            'Approving this price needs the right to approve discounts.',
          );
        }
        const settings = await loadSettings(tx, ctx.organizationId);
        await completeConfirmation(tx, ctx, booking, 'PENDING_APPROVAL', settings.timeZone, true);
        await writeAudit(tx, ctx, {
          ...audit,
          action: 'booking.approved',
          before: { status: 'PENDING_APPROVAL' },
          after: { status: 'CONFIRMED', agreementValue: money(booking.agreementValue) },
        });
        return finish(tx, ctx, booking.id);
      });
    },

    /** The sale agreement was executed (booking.confirm). */
    async recordAgreement(
      ctx: TenantContext,
      bookingId: string,
      input: BookingAgreementInput,
    ): Promise<BookingDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const { booking } = await lockBooking(tx, ctx, bookingId, 'booking.confirm');
        if (booking.status !== 'CONFIRMED')
          throw wrongStatus(booking.status, 'marked as agreement signed');
        assertVersion(booking, input.version);
        const settings = await loadSettings(tx, ctx.organizationId);
        assertNotFuture('agreementDate', input.agreementDate, settings.timeZone);
        await tx.booking.update({
          where: { id: booking.id },
          data: {
            status: 'AGREEMENT_SIGNED',
            agreementDate: new Date(`${input.agreementDate}T00:00:00.000Z`),
            agreementNumber: input.agreementNumber,
            version: { increment: 1 },
          },
          select: { id: true },
        });
        await addEvent(
          tx,
          ctx.organizationId,
          ctx.memberId,
          booking.id,
          'CONFIRMED',
          'AGREEMENT_SIGNED',
          `Agreement dated ${input.agreementDate}`,
        );
        await writeAudit(tx, ctx, {
          action: 'booking.agreement_signed',
          entityType: 'booking',
          entityId: booking.id,
          entityLabel: bookingLabel(booking),
          before: { status: 'CONFIRMED' },
          after: {
            status: 'AGREEMENT_SIGNED',
            agreementDate: input.agreementDate,
            agreementNumber: input.agreementNumber,
          },
        });
        return finish(tx, ctx, booking.id);
      });
    },

    /** The sale deed was registered (booking.confirm): the unit is SOLD. */
    async recordRegistration(
      ctx: TenantContext,
      bookingId: string,
      input: BookingRegistrationInput,
    ): Promise<BookingDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const { booking } = await lockBooking(tx, ctx, bookingId, 'booking.confirm');
        if (booking.status !== 'AGREEMENT_SIGNED')
          throw wrongStatus(booking.status, 'marked as registered');
        assertVersion(booking, input.version);
        const settings = await loadSettings(tx, ctx.organizationId);
        assertNotFuture('registrationDate', input.registrationDate, settings.timeZone);
        const agreementDate = booking.agreementDate?.toISOString().slice(0, 10);
        if (agreementDate && input.registrationDate < agreementDate) {
          throw invalidField('registrationDate', 'Cannot be before the agreement date');
        }
        await tx.booking.update({
          where: { id: booking.id },
          data: {
            status: 'REGISTERED',
            registrationDate: new Date(`${input.registrationDate}T00:00:00.000Z`),
            registrationNumber: input.registrationNumber,
            version: { increment: 1 },
          },
          select: { id: true },
        });
        await setUnitStatus(tx, ctx, booking.unitId, 'SOLD');
        await addEvent(
          tx,
          ctx.organizationId,
          ctx.memberId,
          booking.id,
          'AGREEMENT_SIGNED',
          'REGISTERED',
          `Registered on ${input.registrationDate}`,
        );
        await writeAudit(tx, ctx, {
          action: 'booking.registered',
          entityType: 'booking',
          entityId: booking.id,
          entityLabel: bookingLabel(booking),
          before: { status: 'AGREEMENT_SIGNED' },
          after: {
            status: 'REGISTERED',
            registrationDate: input.registrationDate,
            registrationNumber: input.registrationNumber,
          },
        });
        return finish(tx, ctx, booking.id);
      });
    },

    /**
     * Cancel a sold booking (booking.cancel; a registered one needs
     * booking.cancel_registered). Records the terms (amount paid, deduction, refund) and
     * lets finance post them (open demands cancelled, refund payable, cancellation charges).
     * The unit becomes AVAILABLE, unpaid instalments are cancelled, and the lead goes back
     * to NEGOTIATION.
     */
    async cancel(
      ctx: TenantContext,
      bookingId: string,
      input: BookingCancelInput,
    ): Promise<BookingDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const { booking } = await lockBooking(tx, ctx, bookingId, 'booking.cancel');
        if (!['CONFIRMED', 'AGREEMENT_SIGNED', 'REGISTERED'].includes(booking.status)) {
          throw wrongStatus(
            booking.status,
            'cancelled (release a hold or reject an approval instead)',
          );
        }
        if (booking.status === 'REGISTERED') {
          assertBookingPermission(ctx, booking.projectId, 'booking.cancel_registered');
        }
        assertVersion(booking, input.version);
        // Finance settles the money in this transaction: open demands are cancelled and
        // everything cleared (allocated or not) moves to refunds payable / cancellation
        // charges. It refuses while cheques await clearance or the deduction is too high.
        const { amountPaid, refundAmount: refund } = await postBookingCancellation(
          tx,
          ctx,
          booking.id,
          { deductionAmount: input.deductionAmount },
        );
        const deduction = D(input.deductionAmount);
        const now = new Date();
        await tx.booking.update({
          where: { id: booking.id },
          data: { status: 'CANCELLED', closedAt: now, version: { increment: 1 } },
          select: { id: true },
        });
        await tx.bookingScheduleItem.updateMany({
          where: {
            organizationId: ctx.organizationId,
            bookingId: booking.id,
            status: { notIn: ['PAID'] },
          },
          data: { status: 'CANCELLED' },
        });
        await tx.bookingCancellation.create({
          data: {
            id: uuidv7(),
            organizationId: ctx.organizationId,
            bookingId: booking.id,
            statusBefore: booking.status,
            reason: input.reason,
            amountPaid,
            deductionAmount: deduction,
            refundAmount: refund,
            cancelledByMemberId: ctx.memberId,
          },
          select: { id: true },
        });
        await setUnitStatus(tx, ctx, booking.unitId, 'AVAILABLE');
        if (booking.leadId) {
          await reopenLeadAfterCancellation(
            tx,
            ctx,
            booking.leadId,
            booking.id,
            booking.bookingNumber,
          );
        }
        await addEvent(
          tx,
          ctx.organizationId,
          ctx.memberId,
          booking.id,
          booking.status,
          'CANCELLED',
          input.reason,
        );
        await writeAudit(tx, ctx, {
          action: 'booking.cancelled',
          entityType: 'booking',
          entityId: booking.id,
          entityLabel: bookingLabel(booking),
          before: { status: booking.status },
          after: {
            status: 'CANCELLED',
            reason: input.reason,
            amountPaid: amountPaid.toFixed(2),
            deductionAmount: deduction.toFixed(2),
            refundAmount: refund.toFixed(2),
          },
        });
        return finish(tx, ctx, booking.id);
      });
    },

    /**
     * Transfer to a new owner (booking.transfer): the booking closes as TRANSFERRED and a
     * successor booking for the new customer takes over the unit, the frozen price and
     * the schedule (unpaid instalments move; paid ones stay on the old booking as
     * history). Returns the successor.
     */
    async transfer(
      ctx: TenantContext,
      bookingId: string,
      input: BookingTransferInput,
    ): Promise<BookingDto> {
      return withTenant(prisma, ctx, async (tx) => {
        const { booking } = await lockBooking(tx, ctx, bookingId, 'booking.transfer');
        assertCustomerAccess(ctx, booking.projectId);
        if (booking.status !== 'CONFIRMED' && booking.status !== 'AGREEMENT_SIGNED') {
          throw wrongStatus(booking.status, 'transferred');
        }
        assertVersion(booking, input.version);
        if (input.customerId === booking.customerId) {
          throw invalidField('customerId', 'Choose a different customer');
        }
        await assertNoOpenDemands(tx, ctx, booking.id);
        const customer = await loadActiveCustomer(tx, ctx, input.customerId, 'customerId');
        const now = new Date();
        await tx.booking.update({
          where: { id: booking.id },
          data: { status: 'TRANSFERRED', closedAt: now, version: { increment: 1 } },
          select: { id: true },
        });
        const number = await nextSequenceValue(tx, ctx.organizationId, BOOKING_SEQUENCE_KEY);
        const successorId = uuidv7();
        await tx.booking.create({
          data: {
            id: successorId,
            organizationId: ctx.organizationId,
            projectId: booking.projectId,
            unitId: booking.unitId,
            customerId: customer.id,
            bookingNumber: formatSequence(BOOKING_NUMBER_PREFIX, number),
            status: booking.status,
            salesMemberId: booking.salesMember?.id ?? null,
            channelPartnerName: booking.channelPartnerName,
            listPrice: booking.listPrice,
            discountAmount: booking.discountAmount,
            discountReason: booking.discountReason,
            gstAmount: booking.gstAmount,
            agreementValue: booking.agreementValue,
            paymentPlanId: booking.paymentPlanId,
            paymentPlanName: booking.paymentPlanName,
            heldByMemberId: ctx.memberId,
            confirmationRequestedAt: booking.confirmationRequestedAt
              ? new Date(booking.confirmationRequestedAt)
              : now,
            confirmedAt: now,
            agreementDate: booking.agreementDate,
            agreementNumber: booking.agreementNumber,
            transferredFromId: booking.id,
            notes: input.reason,
          },
          select: { id: true },
        });
        await tx.bookingPriceComponent.createMany({
          data: booking.priceComponents.map((c, index) => ({
            id: uuidv7(),
            organizationId: ctx.organizationId,
            bookingId: successorId,
            componentType: c.componentType,
            label: c.label,
            amount: c.amount,
            discountAmount: c.discountAmount,
            gstRate: c.gstRate,
            gstAmount: c.gstAmount,
            sortOrder: index + 1,
          })),
        });
        const open = booking.schedule.filter(
          (s) => s.status !== 'PAID' && s.status !== 'CANCELLED' && s.status !== 'WAIVED',
        );
        if (open.length > 0) {
          await tx.bookingScheduleItem.createMany({
            data: open.map((s, index) => ({
              id: uuidv7(),
              organizationId: ctx.organizationId,
              bookingId: successorId,
              sortOrder: index + 1,
              label: s.label,
              percentage: s.percentage,
              trigger: s.trigger,
              daysAfter: s.daysAfter,
              dueDate: s.dueDate,
              amount: s.amount,
              gstAmount: s.gstAmount,
              paidAmount: s.paidAmount,
              status: s.status,
            })),
          });
          await tx.bookingScheduleItem.updateMany({
            where: { id: { in: open.map((s) => s.id) }, organizationId: ctx.organizationId },
            data: { status: 'CANCELLED' },
          });
        }
        await tx.bookingTransfer.create({
          data: {
            id: uuidv7(),
            organizationId: ctx.organizationId,
            fromBookingId: booking.id,
            toBookingId: successorId,
            fromCustomerId: booking.customerId,
            toCustomerId: customer.id,
            transferFee: D(input.transferFee),
            reason: input.reason,
            transferredByMemberId: ctx.memberId,
          },
          select: { id: true },
        });
        const successor = await readBooking(tx, successorId);
        await addEvent(
          tx,
          ctx.organizationId,
          ctx.memberId,
          booking.id,
          booking.status,
          'TRANSFERRED',
          `Transferred to ${customer.customerCode} ${customer.fullName} (${successor.bookingNumber})`,
        );
        await addEvent(
          tx,
          ctx.organizationId,
          ctx.memberId,
          successorId,
          null,
          booking.status,
          `Transferred from ${booking.customer.customerCode} ${booking.customer.fullName} (${booking.bookingNumber})`,
        );
        await writeAudit(tx, ctx, {
          action: 'booking.transferred',
          entityType: 'booking',
          entityId: booking.id,
          entityLabel: bookingLabel(booking),
          before: {
            status: booking.status,
            customer: `${booking.customer.customerCode} ${booking.customer.fullName}`,
          },
          after: {
            status: 'TRANSFERRED',
            customer: `${customer.customerCode} ${customer.fullName}`,
            successor: successor.bookingNumber,
            transferFee: D(input.transferFee).toFixed(2),
          },
        });
        return toBookingDto(successor, ctx);
      });
    },
  };
}

export type BookingsService = ReturnType<typeof createBookingsService>;

/** Exposed for the customers module: live bookings block archiving a customer. */
export async function countLiveBookingsOfCustomer(
  tx: TenantTx,
  organizationId: string,
  customerId: string,
): Promise<number> {
  return tx.booking.count({
    where: {
      organizationId,
      customerId,
      status: {
        in: ['ON_HOLD', 'PENDING_APPROVAL', 'CONFIRMED', 'AGREEMENT_SIGNED', 'REGISTERED'],
      },
    },
  });
}

export { bookingSelect };
