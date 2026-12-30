import {
  BOOKING_LABELS,
  ErrorCode,
  LIVE_BOOKING_STATUSES,
  type BookingDto,
  type BookingStatus,
  type BookingSummaryDto,
  type PermissionKey,
} from '@buildora/shared';
import type { Prisma } from '../../database/prisma.js';
import type { TenantTx } from '../../database/tenant.js';
import { AppError, NotFoundError } from '../../shared/errors/app-error.js';
import { uuidv7 } from '../../shared/ids.js';
import type { TenantContext } from '../../types/context.js';
import { writeSystemAudit } from '../audit/audit.writer.js';
import { hasProjectPermission, projectsWith } from '../authz/project-access.js';
import { canViewLead } from '../crm/lead-access.js';
import { percentText } from './payment-plans.service.js';

// ─── Errors ──────────────────────────────────────────────────────────────────────

export function invalidState(message: string): AppError {
  return new AppError(ErrorCode.INVALID_STATE, message);
}

export function invalidField(field: string, message: string): AppError {
  return new AppError(ErrorCode.VALIDATION_FAILED, 'Some fields are invalid.', {
    details: [{ field, message }],
  });
}

export function unitNotAvailable(message = 'This unit is not available for booking.'): AppError {
  return new AppError(ErrorCode.UNIT_NOT_AVAILABLE, message);
}

export function wrongStatus(status: BookingStatus, action: string): AppError {
  return invalidState(
    `This booking is ${BOOKING_LABELS.bookingStatus[status].toLowerCase()}; it cannot be ${action}.`,
  );
}

// ─── Access ──────────────────────────────────────────────────────────────────────

/**
 * Bookings belong to a project (taken from the database row, never the request).
 * Members who cannot even view bookings there get 404, like for an unknown id; those
 * who see them but lack `key` get 403.
 */
export function assertBookingPermission(
  ctx: TenantContext,
  projectId: string,
  key: PermissionKey,
  notFound = 'Booking not found.',
): void {
  if (hasProjectPermission(ctx, projectId, key)) return;
  if (!hasProjectPermission(ctx, projectId, 'booking.view')) throw new NotFoundError(notFound);
  throw new AppError(ErrorCode.FORBIDDEN, 'You do not have permission to do this.');
}

export function bookingProjectsWhere(ctx: TenantContext): Prisma.BookingWhereInput {
  const scope = projectsWith(ctx, 'booking.view');
  return scope === 'all' ? {} : { projectId: { in: scope } };
}

// ─── Selects & mapping ───────────────────────────────────────────────────────────

const memberRef = { select: { id: true, user: { select: { fullName: true } } } } as const;
const customerRef = { select: { id: true, customerCode: true, fullName: true } } as const;
const toMember = (m: { id: string; user: { fullName: string } }) => ({
  id: m.id,
  name: m.user.fullName,
});
const iso = (d: Date | null) => d?.toISOString() ?? null;
const day = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;
export const money = (d: Prisma.Decimal | null) => (d ? d.toFixed(2) : null);

export const bookingSummarySelect = {
  id: true,
  bookingNumber: true,
  status: true,
  projectId: true,
  unitId: true,
  customerId: true,
  agreementValue: true,
  holdExpiresAt: true,
  confirmedAt: true,
  createdAt: true,
  project: { select: { id: true, code: true, name: true } },
  unit: {
    select: {
      id: true,
      unitNumber: true,
      configuration: true,
      building: { select: { name: true } },
    },
  },
  customer: customerRef,
  salesMember: memberRef,
} satisfies Prisma.BookingSelect;

export const bookingSelect = {
  ...bookingSummarySelect,
  leadId: true,
  channelPartnerName: true,
  listPrice: true,
  discountAmount: true,
  discountReason: true,
  gstAmount: true,
  bookingAmount: true,
  bookingAmountReference: true,
  paymentPlanId: true,
  paymentPlanName: true,
  confirmationRequestedAt: true,
  decidedAt: true,
  agreementDate: true,
  agreementNumber: true,
  registrationDate: true,
  registrationNumber: true,
  closedAt: true,
  transferredFromId: true,
  notes: true,
  version: true,
  updatedAt: true,
  lead: {
    select: {
      id: true,
      fullName: true,
      status: true,
      deletedAt: true,
      projectId: true,
      assignedMemberId: true,
      createdByMemberId: true,
    },
  },
  heldBy: memberRef,
  decidedBy: memberRef,
  transferredFrom: { select: { id: true, bookingNumber: true } },
  successor: { select: { id: true, bookingNumber: true } },
  applicants: {
    select: { relation: true, customer: customerRef },
    orderBy: { position: 'asc' },
  },
  priceComponents: {
    select: {
      componentType: true,
      label: true,
      amount: true,
      discountAmount: true,
      gstRate: true,
      gstAmount: true,
    },
    orderBy: { sortOrder: 'asc' },
  },
  schedule: {
    select: {
      id: true,
      label: true,
      percentage: true,
      trigger: true,
      daysAfter: true,
      dueDate: true,
      amount: true,
      gstAmount: true,
      paidAmount: true,
      status: true,
    },
    orderBy: { sortOrder: 'asc' },
  },
  events: {
    select: {
      id: true,
      fromStatus: true,
      toStatus: true,
      note: true,
      actorMemberId: true,
      createdAt: true,
      actor: memberRef,
    },
    orderBy: { id: 'asc' },
  },
  cancellation: {
    select: {
      reason: true,
      amountPaid: true,
      deductionAmount: true,
      refundAmount: true,
      createdAt: true,
      cancelledBy: memberRef,
    },
  },
} satisfies Prisma.BookingSelect;

export type BookingSummaryRow = Prisma.BookingGetPayload<{ select: typeof bookingSummarySelect }>;
export type BookingRow = Prisma.BookingGetPayload<{ select: typeof bookingSelect }>;

export function toBookingSummaryDto(r: BookingSummaryRow): BookingSummaryDto {
  return {
    id: r.id,
    bookingNumber: r.bookingNumber,
    status: r.status,
    project: r.project,
    unit: {
      id: r.unit.id,
      unitNumber: r.unit.unitNumber,
      buildingName: r.unit.building.name,
      configuration: r.unit.configuration,
    },
    customer: r.customer,
    salesMember: r.salesMember ? toMember(r.salesMember) : null,
    agreementValue: money(r.agreementValue),
    holdExpiresAt: iso(r.holdExpiresAt),
    confirmedAt: iso(r.confirmedAt),
    createdAt: r.createdAt.toISOString(),
  };
}

/** The lead is named only for members who may open THAT lead (lead-access.ts). */
export function toBookingDto(r: BookingRow, ctx: TenantContext): BookingDto {
  const canSeeLead = r.lead !== null && canViewLead(ctx, r.lead);
  return {
    ...toBookingSummaryDto(r),
    lead:
      r.lead && canSeeLead && !r.lead.deletedAt
        ? { id: r.lead.id, fullName: r.lead.fullName }
        : null,
    coApplicants: r.applicants.map((a) => ({ ...a.customer, relation: a.relation })),
    channelPartnerName: r.channelPartnerName,
    listPrice: money(r.listPrice),
    discountAmount: r.discountAmount.toFixed(2),
    discountReason: r.discountReason,
    gstAmount: money(r.gstAmount),
    bookingAmount: money(r.bookingAmount),
    bookingAmountReference: r.bookingAmountReference,
    paymentPlan: r.paymentPlanName ? { id: r.paymentPlanId, name: r.paymentPlanName } : null,
    heldBy: toMember(r.heldBy),
    confirmationRequestedAt: iso(r.confirmationRequestedAt),
    decidedBy: r.decidedBy ? toMember(r.decidedBy) : null,
    decidedAt: iso(r.decidedAt),
    agreementDate: day(r.agreementDate),
    agreementNumber: r.agreementNumber,
    registrationDate: day(r.registrationDate),
    registrationNumber: r.registrationNumber,
    closedAt: iso(r.closedAt),
    transferredFrom: r.transferredFrom,
    transferredTo: r.successor,
    cancellation: r.cancellation
      ? {
          reason: r.cancellation.reason,
          amountPaid: r.cancellation.amountPaid.toFixed(2),
          deductionAmount: r.cancellation.deductionAmount.toFixed(2),
          refundAmount: r.cancellation.refundAmount.toFixed(2),
          cancelledBy: toMember(r.cancellation.cancelledBy),
          createdAt: r.cancellation.createdAt.toISOString(),
        }
      : null,
    notes: r.notes,
    priceComponents: r.priceComponents.map((c) => ({
      componentType: c.componentType,
      label: c.label,
      amount: c.amount.toFixed(2),
      discountAmount: c.discountAmount.toFixed(2),
      gstRate: c.gstRate.toFixed(2),
      gstAmount: c.gstAmount.toFixed(2),
    })),
    schedule: r.schedule.map((s) => ({
      id: s.id,
      label: s.label,
      percentage: percentText(s.percentage),
      trigger: s.trigger,
      daysAfter: s.daysAfter,
      dueDate: day(s.dueDate),
      amount: s.amount.toFixed(2),
      gstAmount: s.gstAmount.toFixed(2),
      total: s.amount.plus(s.gstAmount).toFixed(2),
      paidAmount: s.paidAmount.toFixed(2),
      status: s.status,
    })),
    events: r.events.map((e) => ({
      id: e.id,
      fromStatus: e.fromStatus,
      toStatus: e.toStatus,
      note: e.note,
      actor: e.actor ? toMember(e.actor) : null,
      createdAt: e.createdAt.toISOString(),
    })),
    version: r.version,
    updatedAt: r.updatedAt.toISOString(),
  };
}

export async function readBooking(tx: TenantTx, bookingId: string): Promise<BookingRow> {
  return tx.booking.findFirstOrThrow({ where: { id: bookingId }, select: bookingSelect });
}

// ─── Locking ─────────────────────────────────────────────────────────────────────
//
// Lock order, everywhere: UNIT → BOOKING(S) → LEAD. Holding the unit's row lock
// serialises every booking action on that unit (docs/DATABASE_SCHEMA.md §8), so state
// checks can never pass on a stale read.

export const unitForBookingSelect = {
  id: true,
  projectId: true,
  unitNumber: true,
  status: true,
  basePrice: true,
  baseGstRate: true,
  floorPrice: true,
  version: true,
  building: { select: { name: true, project: { select: { name: true, archivedAt: true } } } },
  charges: {
    select: { chargeType: true, label: true, amount: true, gstRate: true },
    orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
  },
} satisfies Prisma.PropertyUnitSelect;

export type UnitForBooking = Prisma.PropertyUnitGetPayload<{ select: typeof unitForBookingSelect }>;

export async function lockUnitRow(tx: TenantTx, ctx: TenantContext, unitId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM property_units
                     WHERE id = ${unitId}::uuid AND organization_id = ${ctx.organizationId}::uuid
                     FOR UPDATE`;
}

export async function loadUnit(
  tx: TenantTx,
  ctx: TenantContext,
  unitId: string,
): Promise<UnitForBooking | null> {
  return tx.propertyUnit.findFirst({
    where: { id: unitId, organizationId: ctx.organizationId },
    select: unitForBookingSelect,
  });
}

/**
 * Load a booking for a change: lock its unit, then the booking itself, then read it.
 * Invisible (or other organizations') bookings → 404.
 */
export async function lockBooking(
  tx: TenantTx,
  ctx: TenantContext,
  bookingId: string,
  key: PermissionKey,
): Promise<{ booking: BookingRow; unit: UnitForBooking }> {
  const ref = await tx.booking.findFirst({
    where: { id: bookingId, organizationId: ctx.organizationId },
    select: { unitId: true, projectId: true },
  });
  if (!ref) throw new NotFoundError('Booking not found.');
  assertBookingPermission(ctx, ref.projectId, key);
  await lockUnitRow(tx, ctx, ref.unitId);
  await tx.$queryRaw`SELECT id FROM bookings
                     WHERE id = ${bookingId}::uuid AND organization_id = ${ctx.organizationId}::uuid
                     FOR UPDATE`;
  const unit = await loadUnit(tx, ctx, ref.unitId);
  if (!unit) throw new NotFoundError('Booking not found.');
  return { booking: await readBooking(tx, bookingId), unit };
}

// ─── History ─────────────────────────────────────────────────────────────────────

export async function addEvent(
  tx: TenantTx,
  organizationId: string,
  actorMemberId: string | null,
  bookingId: string,
  fromStatus: BookingStatus | null,
  toStatus: BookingStatus,
  note: string | null = null,
): Promise<void> {
  await tx.bookingEvent.create({
    data: {
      id: uuidv7(),
      organizationId,
      bookingId,
      fromStatus,
      toStatus,
      note: note?.slice(0, 500) ?? null,
      actorMemberId,
    },
    select: { id: true },
  });
}

/** How a booking is named in audit records and history. */
export const bookingLabel = (b: {
  bookingNumber: string;
  unit: { unitNumber: string; building: { name: string } };
}) => `${b.bookingNumber} · ${b.unit.building.name} ${b.unit.unitNumber}`;

// ─── Unit status ─────────────────────────────────────────────────────────────────

/** The unit follows its booking (the caller holds the unit's row lock). */
export async function setUnitStatus(
  tx: TenantTx,
  ctx: Pick<TenantContext, 'organizationId'>,
  unitId: string,
  status: 'AVAILABLE' | 'ON_HOLD' | 'BOOKED' | 'SOLD',
): Promise<void> {
  await tx.propertyUnit.updateMany({
    where: { id: unitId, organizationId: ctx.organizationId },
    data: { status, statusReason: null, version: { increment: 1 } },
  });
}

// ─── Lazy expiry ─────────────────────────────────────────────────────────────────

/**
 * Expire holds whose time ran out (docs/DATABASE_SCHEMA.md §8, "lazy expiry"): the
 * booking becomes EXPIRED and its unit AVAILABLE again. Runs inside whatever request
 * looks at bookings or units, so screens never show a stale hold (a background sweeper
 * will do the same proactively once the job queue exists).
 *
 * Units another transaction is working on right now are skipped (SKIP LOCKED): that
 * transaction expires the hold itself under the unit lock, and a read never waits.
 */
export async function expireDueHolds(
  tx: TenantTx,
  organizationId: string,
  scope: { unitIds?: string[]; projectIds?: string[] | 'all' } = {},
): Promise<number> {
  const now = new Date();
  const due = await tx.booking.findMany({
    where: {
      organizationId,
      status: 'ON_HOLD',
      holdExpiresAt: { lt: now },
      ...(scope.unitIds ? { unitId: { in: scope.unitIds } } : {}),
      ...(Array.isArray(scope.projectIds) ? { projectId: { in: scope.projectIds } } : {}),
    },
    select: { id: true, unitId: true },
    take: 200,
  });
  let expired = 0;
  for (const b of due) {
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM property_units
      WHERE id = ${b.unitId}::uuid AND organization_id = ${organizationId}::uuid
      FOR UPDATE SKIP LOCKED`;
    if (locked.length === 0) continue;
    const changed = await tx.booking.updateMany({
      where: { id: b.id, organizationId, status: 'ON_HOLD', holdExpiresAt: { lt: now } },
      data: { status: 'EXPIRED', closedAt: now, version: { increment: 1 } },
    });
    if (changed.count === 0) continue;
    // Only a unit still ON_HOLD goes back to AVAILABLE.
    await tx.propertyUnit.updateMany({
      where: { id: b.unitId, organizationId, status: 'ON_HOLD' },
      data: { status: 'AVAILABLE', version: { increment: 1 } },
    });
    const row = await tx.booking.findFirstOrThrow({
      where: { id: b.id },
      select: {
        bookingNumber: true,
        holdExpiresAt: true,
        unit: { select: { unitNumber: true, building: { select: { name: true } } } },
      },
    });
    await addEvent(tx, organizationId, null, b.id, 'ON_HOLD', 'EXPIRED', 'The hold ran out');
    await writeSystemAudit(tx, organizationId, {
      action: 'booking.expired',
      entityType: 'booking',
      entityId: b.id,
      entityLabel: bookingLabel(row),
      before: { status: 'ON_HOLD', holdExpiresAt: row.holdExpiresAt?.toISOString() ?? null },
      after: { status: 'EXPIRED' },
    });
    expired += 1;
  }
  return expired;
}

export const isLive = (status: BookingStatus) =>
  (LIVE_BOOKING_STATUSES as readonly BookingStatus[]).includes(status);
