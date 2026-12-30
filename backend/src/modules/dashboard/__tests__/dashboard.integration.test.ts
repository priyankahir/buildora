import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AccountDto, BookingDto, DashboardSummaryDto, InvoiceDto } from '@buildora/shared';
import { disconnectTestClients } from '../../../test/db.js';
import { hasTestDatabase } from '../../../test/helpers.js';
import {
  createBookingWorld,
  holdUnit,
  soldBooking,
  type BookingWorld,
} from '../../bookings/__tests__/booking-world.js';
import { createLead, data, type Person } from '../../crm/__tests__/crm-world.js';
import { localDay, monthsEndingWith } from '../dashboard.service.js';

describe('dashboard date helpers', () => {
  it('lists the last months oldest first, across a year boundary', () => {
    expect(monthsEndingWith('2026-02', 4)).toEqual(['2025-11', '2025-12', '2026-01', '2026-02']);
  });
  it('takes "today" in the organization time zone', () => {
    // 20:00 UTC on 31 Dec is already 1 Jan in India.
    expect(localDay(new Date('2026-12-31T20:00:00Z'), 'Asia/Kolkata')).toBe('2027-01-01');
    expect(localDay(new Date('2026-12-31T20:00:00Z'), 'UTC')).toBe('2026-12-31');
  });
});

describe.skipIf(!hasTestDatabase)('GET /organization/dashboard (Phase 6.6)', () => {
  let w: BookingWorld;
  let hold: BookingDto;
  let overdue: InvoiceDto;

  const summary = async (who: Person | 'otherOwner') => {
    const res = await w.as(who).get('/dashboard');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return data<DashboardSummaryDto>(res);
  };

  beforeAll(async () => {
    w = await createBookingWorld();
    const today = localDay(new Date(), 'Asia/Kolkata');

    // Sales: two sold units in SKY, one in PARK, one live hold in SKY expiring within a day.
    const sky = await soldBooking(w, 'p1');
    await soldBooking(w, 'p1');
    await soldBooking(w, 'p2');
    hold = await holdUnit(w, 'owner', w.nextUnit('p1'));
    await w.db((tx) =>
      tx.booking.update({
        where: { id: hold.id },
        data: { holdExpiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000) },
        select: { id: true },
      }),
    );

    // Receivables: the SKY booking's first instalment (450,000) demanded, due in the past,
    // and 100,000 of it collected today.
    const created = await w.as('owner').send('post', '/finance/invoices', {
      bookingId: sky.id,
      scheduleItemIds: [sky.schedule[0]?.id],
      dueDate: '2026-01-15',
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const draft = data<InvoiceDto>(created);
    const issued = await w
      .as('owner')
      .send('post', `/finance/invoices/${draft.id}/issue`, { version: draft.version });
    expect(issued.status, JSON.stringify(issued.body)).toBe(200);
    overdue = data<InvoiceDto>(issued);

    const accounts = data<AccountDto[]>(await w.as('owner').get('/finance/deposit-accounts'));
    const bank = accounts.find((a) => a.systemKey === 'BANK');
    const paid = await w
      .as('owner')
      .send('post', '/finance/payments', {
        bookingId: sky.id,
        mode: 'NEFT',
        paymentDate: today,
        depositAccountId: bank?.id,
        amount: '100000',
        allocations: [{ invoiceId: overdue.id, amount: '100000' }],
      })
      .set('Idempotency-Key', randomUUID());
    expect(paid.status, JSON.stringify(paid.body)).toBe(201);

    // CRM: an open lead for Esha with a follow-up due tomorrow.
    const lead = await createLead(w, 'exec1', { fullName: 'Dashboard Lead' });
    const fu = await w.as('exec1').send('post', `/crm/leads/${lead.id}/follow-ups`, {
      dueAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    });
    expect(fu.status, JSON.stringify(fu.body)).toBe(201);
  }, 240_000);

  afterAll(async () => {
    await disconnectTestClients();
  });

  it('gives the owner every section for the whole organization', async () => {
    const s = await summary('owner');
    expect(s.timeZone).toBe('Asia/Kolkata');
    expect(s.projects).toEqual({ active: 2 }); // the archived project is not counted
    expect(s.units).toMatchObject({ total: 80, available: 76, onHold: 1, booked: 3, sold: 0 });
    expect(s.units?.byProject.map((p) => [p.code, p.available, p.onHold, p.booked])).toEqual([
      ['PARK', 39, 0, 1],
      ['SKY', 37, 1, 2],
    ]);

    expect(s.sales?.monthly).toHaveLength(6);
    expect(s.sales?.monthly.at(-1)?.month).toBe(s.month);
    expect(s.sales?.bookingsThisMonth).toBe(3);
    expect(s.sales?.bookingValueThisMonth).toBe('13500000.00');
    expect(s.sales?.holdsExpiringSoon.map((h) => h.bookingId)).toEqual([hold.id]);

    expect(s.collections?.thisMonth).toBe('100000.00');
    expect(s.collections?.monthly.at(-1)).toEqual({ month: s.month, amount: '100000.00' });

    expect(s.receivables).toMatchObject({
      outstanding: '350000.00',
      overdue: '350000.00',
      overdueCount: 1,
    });
    expect(s.receivables?.overdueDemands[0]).toMatchObject({
      invoiceId: overdue.id,
      invoiceNumber: overdue.invoiceNumber,
      customerName: 'Asha Buyer',
      dueDate: '2026-01-15',
      outstanding: '350000.00',
    });

    expect(s.crm?.openLeads).toBeGreaterThanOrEqual(1);
    // The owner is not assigned Esha's follow-up.
    expect(s.crm?.myFollowUps).toEqual([]);
  });

  it('lists a sales executive’s own follow-ups', async () => {
    const s = await summary('exec1');
    expect(s.crm?.myFollowUps.map((f) => [f.leadName, f.overdue])).toEqual([
      ['Dashboard Lead', false],
    ]);
  });

  it('limits a project-scoped member to that project', async () => {
    // Sunil holds Sales Executive in SKY only.
    const s = await summary('scoped');
    expect(s.projects).toEqual({ active: 1 });
    expect(s.units?.byProject.map((p) => p.code)).toEqual(['SKY']);
    expect(s.units?.total).toBe(40);
    expect(s.sales?.bookingsThisMonth).toBe(2);
    expect(s.sales?.bookingValueThisMonth).toBe('9000000.00');
  });

  it('leaves out the sections a member may not see', async () => {
    // HR has no sales, finance or CRM permissions.
    const s = await summary('hr');
    expect(s.sales).toBeNull();
    expect(s.collections).toBeNull();
    expect(s.receivables).toBeNull();
    expect(s.crm).toBeNull();
  });

  it('never mixes in another organization’s figures', async () => {
    const s = await summary('otherOwner');
    expect(s.projects).toEqual({ active: 1 });
    expect(s.units?.total).toBe(0);
    expect(s.sales?.bookingsThisMonth).toBe(0);
    expect(s.sales?.holdsExpiringSoon).toEqual([]);
    expect(s.collections?.thisMonth).toBe('0.00');
    expect(s.receivables).toMatchObject({ outstanding: '0.00', overdueCount: 0 });
    expect(s.crm?.openLeads).toBe(0);
  });

  it('treats a non-member as if the organization did not exist', async () => {
    const res = await w.as('otherOwner', w.orgId).get('/dashboard');
    expect(res.status).toBe(404);
  });
});
