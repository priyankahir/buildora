import { expect } from 'vitest';
import type { BookingDto, CustomerDto, PaymentPlanDto } from '@buildora/shared';
import {
  createCrmWorld,
  data,
  phone,
  type CrmWorld,
  type Person,
} from '../../crm/__tests__/crm-world.js';

/**
 * The CRM world (owner, sales manager, two sales executives, read-only member, HR,
 * a salesperson scoped to project SKY, a second organization) plus what bookings need:
 * a tower with 40 units in each project, a standard payment plan and customers.
 */
export interface BookingWorld extends CrmWorld {
  units: { p1: string[]; p2: string[] };
  planId: string;
  customers: { a: CustomerDto; b: CustomerDto; c: CustomerDto };
  /** A fresh, never-used unit of the project (each test takes its own). */
  nextUnit: (project: 'p1' | 'p2') => string;
}

export const STANDARD_PLAN = [
  { label: 'Booking amount', percentage: '10', trigger: 'ON_BOOKING' },
  { label: 'Within 30 days', percentage: '40', trigger: 'DAYS_AFTER_BOOKING', daysAfter: 30 },
  { label: 'On possession', percentage: '50', trigger: 'ON_STAGE' },
];

export async function createBookingWorld(): Promise<BookingWorld> {
  const w = await createCrmWorld();

  const tower = async (projectId: string) => {
    const b = await w.as('owner').send('post', `/projects/${projectId}/buildings`, {
      name: 'Tower A',
      code: 'A',
      kind: 'TOWER',
      highestLevel: 9,
    });
    expect(b.status, JSON.stringify(b.body)).toBe(201);
    const buildingId = data<{ id: string }>(b).id;
    const bulk = await w.as('owner').send('post', `/buildings/${buildingId}/units/bulk`, {
      floorFrom: 0,
      floorTo: 9,
      unitsPerFloor: 4,
      unitType: 'APARTMENT',
      configuration: '2BHK',
      basePrice: '4500000',
    });
    expect(bulk.status, JSON.stringify(bulk.body)).toBe(201);
    const rows = await w.db((tx) =>
      tx.propertyUnit.findMany({
        where: { buildingId },
        select: { id: true },
        orderBy: { unitNumber: 'asc' },
      }),
    );
    expect(rows.length).toBe(40);
    return rows.map((r) => r.id);
  };
  const units = { p1: await tower(w.projects.p1), p2: await tower(w.projects.p2) };

  const plan = await w.as('owner').send('post', '/payment-plans', {
    name: 'Standard 10-40-50',
    milestones: STANDARD_PLAN,
  });
  expect(plan.status, JSON.stringify(plan.body)).toBe(201);

  const customer = async (fullName: string) => {
    const res = await w.as('owner').send('post', '/customers', { fullName, phone: phone() });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return data<CustomerDto>(res);
  };
  const customers = {
    a: await customer('Asha Buyer'),
    b: await customer('Bharat Buyer'),
    c: await customer('Chetan Buyer'),
  };

  const used = { p1: 0, p2: 0 };
  const nextUnit = (project: 'p1' | 'p2') => {
    const id = units[project][used[project]];
    used[project] += 1;
    if (!id) throw new Error(`Out of test units in ${project}`);
    return id;
  };

  return { ...w, units, planId: data<PaymentPlanDto>(plan).id, customers, nextUnit };
}

/** Hold a unit through the API (201 expected). */
export async function holdUnit(
  w: BookingWorld,
  person: Person,
  unitId: string,
  body: Record<string, unknown> = {},
): Promise<BookingDto> {
  const res = await w.as(person).send('post', '/bookings', {
    unitId,
    customerId: w.customers.a.id,
    ...body,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return data<BookingDto>(res);
}

/** Confirm a hold (200 expected); returns the booking as it is afterwards. */
export async function confirmBooking(
  w: BookingWorld,
  person: Person,
  booking: BookingDto,
  body: Record<string, unknown> = {},
): Promise<BookingDto> {
  const res = await w.as(person).send('post', `/bookings/${booking.id}/confirm`, {
    paymentPlanId: w.planId,
    version: booking.version,
    ...body,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return data<BookingDto>(res);
}

export async function unitStatus(w: BookingWorld, unitId: string): Promise<string> {
  const row = await w.db((tx) =>
    tx.propertyUnit.findFirstOrThrow({ where: { id: unitId }, select: { status: true } }),
  );
  return row.status;
}

/** Hold + confirm (owner, no discount): a CONFIRMED booking. */
export async function soldBooking(
  w: BookingWorld,
  project: 'p1' | 'p2' = 'p1',
  body: Record<string, unknown> = {},
): Promise<BookingDto> {
  const held = await holdUnit(w, 'owner', w.nextUnit(project), body);
  return confirmBooking(w, 'owner', held);
}
