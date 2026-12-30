import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  BookingDto,
  BookingQuoteDto,
  BookingSummaryDto,
  LeadDto,
  UnitDto,
} from '@buildora/shared';
import { withTenant } from '../../../database/tenant.js';
import { disconnectTestClients, ownerPrisma, testPrisma } from '../../../test/db.js';
import { hasTestDatabase } from '../../../test/helpers.js';
import { addDays, todayIn } from '../booking-pricing.js';
import {
  auditFor,
  createLead,
  data,
  errorCode,
  errorFields,
  getLead,
} from '../../crm/__tests__/crm-world.js';
import {
  confirmBooking,
  createBookingWorld,
  holdUnit,
  soldBooking,
  unitStatus,
  type BookingWorld,
} from './booking-world.js';

/** Calendar days in the organization's time zone (the default, Asia/Kolkata). */
const today = () => todayIn('Asia/Kolkata');
const daysFromToday = (n: number) => addDays(today(), n);

/** Phase 6.3: bookings — hold, confirm, approval, expiry, agreement, cancel, transfer. */
describe.skipIf(!hasTestDatabase)('bookings (API)', () => {
  let w: BookingWorld;

  beforeAll(async () => {
    w = await createBookingWorld();
  }, 180_000);

  afterAll(async () => {
    await disconnectTestClients();
  });

  async function setRequiresApproval(on: boolean) {
    await w.db((tx) =>
      tx.organizationSettings.update({
        where: { organizationId: w.orgId },
        data: { bookingRequiresApproval: on },
        select: { organizationId: true },
      }),
    );
  }

  describe('holding a unit', () => {
    it('puts an available unit on hold for the customer with a numbered booking', async () => {
      const unitId = w.nextUnit('p1');
      const b = await holdUnit(w, 'exec1', unitId);
      expect(b).toMatchObject({
        status: 'ON_HOLD',
        customer: { id: w.customers.a.id },
        project: { id: w.projects.p1 },
        salesMember: { id: w.members.exec1 },
        heldBy: { id: w.members.exec1 },
        agreementValue: null,
        version: 1,
      });
      expect(b.bookingNumber).toMatch(/^BKG-\d{5}$/);
      // Default hold: 24 hours.
      const hours = (Date.parse(b.holdExpiresAt ?? '') - Date.now()) / 3_600_000;
      expect(hours).toBeGreaterThan(23.9);
      expect(hours).toBeLessThan(24.1);
      expect(await unitStatus(w, unitId)).toBe('ON_HOLD');
      expect(b.events.map((e) => e.toStatus)).toEqual(['ON_HOLD']);
      const audit = await auditFor(w, b.id);
      expect(audit.map((a) => a.action)).toEqual(['booking.held']);
      // Contact details of the customer never reach the audit log.
      expect(JSON.stringify(audit)).not.toContain(w.customers.a.phone);
    });

    it('refuses units that are held, blocked or not for sale (UNIT_NOT_AVAILABLE)', async () => {
      const held = w.nextUnit('p1');
      await holdUnit(w, 'owner', held);
      const again = await w
        .as('exec1')
        .send('post', '/bookings', { unitId: held, customerId: w.customers.b.id });
      expect(again.status).toBe(409);
      expect(errorCode(again)).toBe('UNIT_NOT_AVAILABLE');

      const blocked = w.nextUnit('p1');
      const unit = data<UnitDto>(await w.as('owner').get(`/units/${blocked}`));
      const block = await w.as('owner').send('post', `/units/${blocked}/status`, {
        status: 'BLOCKED',
        reason: 'Landowner share',
        version: unit.version,
      });
      expect(block.status).toBe(200);
      const res = await w
        .as('owner')
        .send('post', '/bookings', { unitId: blocked, customerId: w.customers.a.id });
      expect(res.status).toBe(409);
      expect(errorCode(res)).toBe('UNIT_NOT_AVAILABLE');
    });

    it('exactly one of many simultaneous holds on one unit wins', async () => {
      const unitId = w.nextUnit('p1');
      const attempts = await Promise.all(
        Array.from({ length: 8 }, (_, i) =>
          w.as(i % 2 ? 'owner' : 'manager').send('post', '/bookings', {
            unitId,
            customerId: i % 2 ? w.customers.a.id : w.customers.b.id,
          }),
        ),
      );
      const statuses = attempts.map((r) => r.status).sort();
      expect(statuses.filter((s) => s === 201)).toHaveLength(1);
      expect(statuses.filter((s) => s === 409)).toHaveLength(7);
      expect(
        attempts
          .filter((r) => r.status === 409)
          .every((r) => errorCode(r) === 'UNIT_NOT_AVAILABLE'),
      ).toBe(true);
      const live = await w.db((tx) =>
        tx.booking.count({ where: { unitId, status: { in: ['ON_HOLD', 'CONFIRMED'] } } }),
      );
      expect(live).toBe(1);
    });

    it('validates the customer and the lead', async () => {
      const unitId = w.nextUnit('p1');
      const unknown = await w.as('owner').send('post', '/bookings', {
        unitId,
        customerId: '01900000-0000-7000-8000-000000000000',
      });
      expect(unknown.status).toBe(422);
      expect(errorFields(unknown)).toContain('customerId');
      // A lead not converted to this customer.
      const lead = await createLead(w, 'owner');
      const wrongLead = await w.as('owner').send('post', '/bookings', {
        unitId,
        customerId: w.customers.a.id,
        leadId: lead.id,
      });
      expect(wrongLead.status).toBe(422);
      expect(errorFields(wrongLead)).toContain('leadId');
      expect(await unitStatus(w, unitId)).toBe('AVAILABLE');
    });

    it('releasing a hold frees the unit', async () => {
      const unitId = w.nextUnit('p1');
      const b = await holdUnit(w, 'exec1', unitId);
      const res = await w.as('exec1').send('post', `/bookings/${b.id}/release`, {
        reason: 'Customer will decide next month',
        version: b.version,
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(data<BookingDto>(res)).toMatchObject({ status: 'CANCELLED' });
      expect(data<BookingDto>(res).closedAt).not.toBeNull();
      expect(await unitStatus(w, unitId)).toBe('AVAILABLE');
      // The unit can be held again.
      await holdUnit(w, 'exec2', unitId, { customerId: w.customers.b.id });
    });
  });

  describe('expiry', () => {
    it('an expired hold is closed when anyone looks, the unit freed, and System is the actor', async () => {
      const unitId = w.nextUnit('p1');
      const b = await holdUnit(w, 'exec1', unitId);
      await w.db((tx) =>
        tx.booking.update({
          where: { id: b.id },
          data: { holdExpiresAt: new Date(Date.now() - 60_000) },
          select: { id: true },
        }),
      );
      const read = data<BookingDto>(await w.as('exec1').get(`/bookings/${b.id}`));
      expect(read.status).toBe('EXPIRED');
      expect(read.events.at(-1)).toMatchObject({ toStatus: 'EXPIRED', actor: null });
      expect(await unitStatus(w, unitId)).toBe('AVAILABLE');
      const audit = await w.db((tx) =>
        tx.auditLog.findFirstOrThrow({
          where: { entityId: b.id, action: 'booking.expired' },
          select: { actorType: true, actorMemberId: true, actorName: true },
        }),
      );
      expect(audit).toEqual({ actorType: 'SYSTEM', actorMemberId: null, actorName: 'System' });
    });

    it('unit screens also release expired holds', async () => {
      const unitId = w.nextUnit('p1');
      const b = await holdUnit(w, 'owner', unitId);
      await w.db((tx) =>
        tx.booking.update({
          where: { id: b.id },
          data: { holdExpiresAt: new Date(Date.now() - 1000) },
          select: { id: true },
        }),
      );
      const unit = data<UnitDto>(await w.as('owner').get(`/units/${unitId}`));
      expect(unit.status).toBe('AVAILABLE');
    });

    it('confirming after the hold ran out fails with HOLD_EXPIRED', async () => {
      const b = await holdUnit(w, 'owner', w.nextUnit('p1'));
      await w.db((tx) =>
        tx.booking.update({
          where: { id: b.id },
          data: { holdExpiresAt: new Date(Date.now() - 1000) },
          select: { id: true },
        }),
      );
      const res = await w.as('owner').send('post', `/bookings/${b.id}/confirm`, {
        paymentPlanId: w.planId,
        version: b.version,
      });
      expect(res.status).toBe(409);
      expect(errorCode(res)).toBe('HOLD_EXPIRED');
    });
  });

  describe('confirmation', () => {
    it('quote previews price and schedule without writing anything', async () => {
      const b = await holdUnit(w, 'exec1', w.nextUnit('p1'));
      const q = data<BookingQuoteDto>(
        await w
          .as('exec1')
          .get(`/bookings/${b.id}/quote?paymentPlanId=${w.planId}&discountAmount=50000`),
      );
      expect(q).toMatchObject({
        listPrice: '4500000.00',
        discountAmount: '50000.00',
        gstAmount: '0.00',
        agreementValue: '4450000.00',
      });
      expect(q.schedule.map((s) => s.amount)).toEqual(['445000.00', '1780000.00', '2225000.00']);
      expect(q.approvalReasons).toEqual(['A discount needs approval.']);
      expect(data<BookingDto>(await w.as('exec1').get(`/bookings/${b.id}`)).version).toBe(1);
    });

    it('confirms at once: price frozen, schedule generated, unit BOOKED, lead WON', async () => {
      const unitId = w.nextUnit('p1');
      // Unit with GST and a parking charge.
      const unit = data<UnitDto>(await w.as('owner').get(`/units/${unitId}`));
      const priced = await w.as('owner').send('put', `/units/${unitId}/pricing`, {
        basePrice: '4500000',
        baseGstRate: '5',
        charges: [
          { chargeType: 'PARKING', label: 'Covered parking', amount: '250000', gstRate: '18' },
        ],
        version: unit.version,
      });
      expect(priced.status, JSON.stringify(priced.body)).toBe(200);
      // A lead converted to a customer, with a pending follow-up.
      const lead = await createLead(w, 'exec1', { fullName: 'Lead To Win' });
      const conv = await w.as('exec1').send('post', `/crm/leads/${lead.id}/convert`, {
        mode: 'new',
        version: lead.version,
        customer: { fullName: 'Lead To Win', phone: lead.phone },
      });
      expect(conv.status, JSON.stringify(conv.body)).toBe(200);
      const customerId = data<LeadDto>(conv).customer?.id;
      const fu = await w.as('exec1').send('post', `/crm/leads/${lead.id}/follow-ups`, {
        dueAt: new Date(Date.now() + 86_400_000).toISOString(),
      });
      expect(fu.status).toBe(201);

      const held = await holdUnit(w, 'exec1', unitId, { customerId, leadId: lead.id });
      const b = await confirmBooking(w, 'exec1', held, {
        bookingAmount: '100000',
        bookingAmountReference: 'UPI 1234',
        channelPartnerName: 'Prime Realty',
        coApplicants: [{ customerId: w.customers.c.id, relation: 'Spouse' }],
      });
      expect(b).toMatchObject({
        status: 'CONFIRMED',
        listPrice: '4750000.00',
        discountAmount: '0.00',
        gstAmount: '270000.00', // 225,000 + 45,000
        agreementValue: '5020000.00',
        bookingAmount: '100000.00',
        channelPartnerName: 'Prime Realty',
        paymentPlan: { id: w.planId, name: 'Standard 10-40-50' },
        holdExpiresAt: null,
        coApplicants: [{ id: w.customers.c.id, relation: 'Spouse' }],
      });
      expect(b.confirmedAt).not.toBeNull();
      expect(b.priceComponents.map((c) => [c.componentType, c.amount, c.gstAmount])).toEqual([
        ['BASE', '4500000.00', '225000.00'],
        ['PARKING', '250000.00', '45000.00'],
      ]);
      expect(b.schedule.map((s) => [s.label, s.amount, s.gstAmount, s.dueDate, s.status])).toEqual([
        ['Booking amount', '475000.00', '27000.00', today(), 'PENDING'],
        ['Within 30 days', '1900000.00', '108000.00', daysFromToday(30), 'PENDING'],
        ['On possession', '2375000.00', '135000.00', null, 'PENDING'],
      ]);
      const total = b.schedule.reduce((s, r) => s + Number(r.total), 0);
      expect(total.toFixed(2)).toBe('5020000.00');
      expect(await unitStatus(w, unitId)).toBe('BOOKED');

      const won = await getLead(w, lead.id);
      expect(won.status).toBe('WON');
      expect(won.nextFollowUpAt).toBeNull();
      // Later price changes never alter the booking.
      const after = data<UnitDto>(await w.as('owner').get(`/units/${unitId}`));
      expect(after.status).toBe('BOOKED');
      expect((await auditFor(w, b.id)).map((a) => a.action)).toEqual([
        'booking.held',
        'booking.confirmed',
      ]);
    });

    it('a discount without booking.discount.approve waits for approval; the unit stays held', async () => {
      const unitId = w.nextUnit('p1');
      const held = await holdUnit(w, 'exec1', unitId);
      const noReason = await w.as('exec1').send('post', `/bookings/${held.id}/confirm`, {
        paymentPlanId: w.planId,
        discountAmount: '50000',
        version: held.version,
      });
      expect(noReason.status).toBe(422);
      expect(errorFields(noReason)).toContain('discountReason');
      const b = await confirmBooking(w, 'exec1', held, {
        discountAmount: '50000',
        discountReason: 'Festive offer',
      });
      expect(b).toMatchObject({
        status: 'PENDING_APPROVAL',
        agreementValue: '4450000.00',
        holdExpiresAt: null,
      });
      expect(b.confirmedAt).toBeNull();
      expect(b.events.at(-1)?.note).toContain('discount');
      expect(await unitStatus(w, unitId)).toBe('ON_HOLD');
      // The executive cannot approve.
      const self = await w.as('exec1').send('post', `/bookings/${b.id}/decision`, {
        decision: 'APPROVED',
        version: b.version,
      });
      expect(self.status).toBe(403);
      // The sales manager approves.
      const ok = await w.as('manager').send('post', `/bookings/${b.id}/decision`, {
        decision: 'APPROVED',
        version: b.version,
      });
      expect(ok.status, JSON.stringify(ok.body)).toBe(200);
      expect(data<BookingDto>(ok)).toMatchObject({
        status: 'CONFIRMED',
        decidedBy: { id: w.members.manager },
      });
      expect(data<BookingDto>(ok).schedule[0]?.dueDate).toBe(today());
      expect(await unitStatus(w, unitId)).toBe('BOOKED');
    });

    it('someone else must approve (four eyes); rejecting frees the unit', async () => {
      await setRequiresApproval(true);
      try {
        const unitId = w.nextUnit('p1');
        const held = await holdUnit(w, 'manager', unitId);
        const b = await confirmBooking(w, 'manager', held);
        expect(b.status).toBe('PENDING_APPROVAL');
        const self = await w.as('manager').send('post', `/bookings/${b.id}/decision`, {
          decision: 'APPROVED',
          version: b.version,
        });
        expect(self.status).toBe(403);
        const noReason = await w.as('owner').send('post', `/bookings/${b.id}/decision`, {
          decision: 'REJECTED',
          version: b.version,
        });
        expect(noReason.status).toBe(422);
        const rejected = await w.as('owner').send('post', `/bookings/${b.id}/decision`, {
          decision: 'REJECTED',
          reason: 'Price too low',
          version: b.version,
        });
        expect(rejected.status, JSON.stringify(rejected.body)).toBe(200);
        expect(data<BookingDto>(rejected)).toMatchObject({
          status: 'CANCELLED',
          decidedBy: { id: w.members.owner },
        });
        expect(data<BookingDto>(rejected).schedule.every((s) => s.status === 'CANCELLED')).toBe(
          true,
        );
        expect(await unitStatus(w, unitId)).toBe('AVAILABLE');
      } finally {
        await setRequiresApproval(false);
      }
    });

    it('rejects stale versions, discounts above the base price and foreign plans', async () => {
      const held = await holdUnit(w, 'owner', w.nextUnit('p1'));
      const stale = await w.as('owner').send('post', `/bookings/${held.id}/confirm`, {
        paymentPlanId: w.planId,
        version: 99,
      });
      expect(stale.status).toBe(409);
      expect(errorCode(stale)).toBe('VERSION_CONFLICT');
      const tooMuch = await w.as('owner').send('post', `/bookings/${held.id}/confirm`, {
        paymentPlanId: w.planId,
        discountAmount: '4500000.01',
        discountReason: 'x',
        version: held.version,
      });
      expect(tooMuch.status).toBe(422);
      expect(errorFields(tooMuch)).toContain('discountAmount');
      const foreignPlan = await w.as('owner').send('post', `/bookings/${held.id}/confirm`, {
        paymentPlanId: '01900000-0000-7000-8000-000000000000',
        version: held.version,
      });
      expect(foreignPlan.status).toBe(422);
      expect(errorFields(foreignPlan)).toContain('paymentPlanId');
      // Nothing was written by the failed attempts.
      const after = data<BookingDto>(await w.as('owner').get(`/bookings/${held.id}`));
      expect(after).toMatchObject({ status: 'ON_HOLD', version: 1, agreementValue: null });
      expect(after.priceComponents).toEqual([]);
    });
  });

  describe('agreement and registration', () => {
    it('records the agreement, then the registration (unit SOLD), with date rules', async () => {
      const b = await soldBooking(w);
      const future = await w.as('owner').send('post', `/bookings/${b.id}/agreement`, {
        agreementDate: daysFromToday(3),
        version: b.version,
      });
      expect(future.status).toBe(422);
      expect(errorFields(future)).toContain('agreementDate');
      const early = await w.as('owner').send('post', `/bookings/${b.id}/registration`, {
        registrationDate: today(),
        version: b.version,
      });
      expect(early.status).toBe(422);
      expect(errorCode(early)).toBe('INVALID_STATE');

      const signed = data<BookingDto>(
        await w.as('owner').send('post', `/bookings/${b.id}/agreement`, {
          agreementDate: daysFromToday(-2),
          agreementNumber: 'AGR/2027/001',
          version: b.version,
        }),
      );
      expect(signed).toMatchObject({ status: 'AGREEMENT_SIGNED', agreementNumber: 'AGR/2027/001' });
      const beforeAgreement = await w.as('owner').send('post', `/bookings/${b.id}/registration`, {
        registrationDate: daysFromToday(-3),
        version: signed.version,
      });
      expect(beforeAgreement.status).toBe(422);
      expect(errorFields(beforeAgreement)).toContain('registrationDate');
      const registered = data<BookingDto>(
        await w.as('owner').send('post', `/bookings/${b.id}/registration`, {
          registrationDate: today(),
          registrationNumber: 'REG-778',
          version: signed.version,
        }),
      );
      expect(registered).toMatchObject({ status: 'REGISTERED', registrationDate: today() });
      expect(await unitStatus(w, b.unit.id)).toBe('SOLD');
    });
  });

  describe('cancellation', () => {
    it('cancels a sold booking: terms recorded, unit available, instalments cancelled, lead reopened', async () => {
      const lead = await createLead(w, 'owner', { fullName: 'Cancel Me' });
      const conv = await w.as('owner').send('post', `/crm/leads/${lead.id}/convert`, {
        mode: 'new',
        version: lead.version,
        customer: { fullName: 'Cancel Me', phone: lead.phone },
      });
      const customerId = data<LeadDto>(conv).customer?.id;
      const b = await soldBooking(w, 'p1', { customerId, leadId: lead.id });
      expect((await getLead(w, lead.id)).status).toBe('WON');

      const tooMuch = await w.as('manager').send('post', `/bookings/${b.id}/cancel`, {
        reason: 'Loan rejected',
        deductionAmount: '10',
        version: b.version,
      });
      expect(tooMuch.status).toBe(422);
      expect(errorFields(tooMuch)).toContain('deductionAmount');
      const res = await w.as('manager').send('post', `/bookings/${b.id}/cancel`, {
        reason: 'Loan rejected',
        version: b.version,
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const c = data<BookingDto>(res);
      expect(c).toMatchObject({
        status: 'CANCELLED',
        cancellation: {
          reason: 'Loan rejected',
          amountPaid: '0.00',
          deductionAmount: '0.00',
          refundAmount: '0.00',
          cancelledBy: { id: w.members.manager },
        },
      });
      expect(c.schedule.every((s) => s.status === 'CANCELLED')).toBe(true);
      expect(await unitStatus(w, b.unit.id)).toBe('AVAILABLE');
      expect((await getLead(w, lead.id)).status).toBe('NEGOTIATION');
      // Holds are released, not cancelled.
      const held = await holdUnit(w, 'owner', w.nextUnit('p1'));
      const wrong = await w.as('owner').send('post', `/bookings/${held.id}/cancel`, {
        reason: 'Nope',
        version: held.version,
      });
      expect(wrong.status).toBe(422);
      expect(errorCode(wrong)).toBe('INVALID_STATE');
    });

    it('a registered booking needs booking.cancel_registered', async () => {
      const b = await soldBooking(w);
      const signed = data<BookingDto>(
        await w.as('owner').send('post', `/bookings/${b.id}/agreement`, {
          agreementDate: today(),
          version: b.version,
        }),
      );
      const reg = data<BookingDto>(
        await w.as('owner').send('post', `/bookings/${b.id}/registration`, {
          registrationDate: today(),
          version: signed.version,
        }),
      );
      const manager = await w.as('manager').send('post', `/bookings/${b.id}/cancel`, {
        reason: 'Dispute',
        version: reg.version,
      });
      expect(manager.status).toBe(403);
      const owner = await w.as('owner').send('post', `/bookings/${b.id}/cancel`, {
        reason: 'Dispute',
        version: reg.version,
      });
      expect(owner.status).toBe(200);
      expect(await unitStatus(w, b.unit.id)).toBe('AVAILABLE');
    });
  });

  describe('transfer', () => {
    it('closes the booking as TRANSFERRED and opens a successor for the new owner', async () => {
      const b = await soldBooking(w);
      const same = await w.as('manager').send('post', `/bookings/${b.id}/transfer`, {
        customerId: b.customer.id,
        version: b.version,
      });
      expect(same.status).toBe(422);
      const res = await w.as('manager').send('post', `/bookings/${b.id}/transfer`, {
        customerId: w.customers.b.id,
        transferFee: '25000',
        reason: 'Resale',
        version: b.version,
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const next = data<BookingDto>(res);
      expect(next).toMatchObject({
        status: 'CONFIRMED',
        customer: { id: w.customers.b.id },
        unit: { id: b.unit.id },
        agreementValue: b.agreementValue,
        transferredFrom: { id: b.id, bookingNumber: b.bookingNumber },
      });
      expect(next.bookingNumber).not.toBe(b.bookingNumber);
      expect(next.schedule.map((s) => s.amount)).toEqual(b.schedule.map((s) => s.amount));
      expect(next.priceComponents).toEqual(b.priceComponents);
      const old = data<BookingDto>(await w.as('manager').get(`/bookings/${b.id}`));
      expect(old).toMatchObject({ status: 'TRANSFERRED', transferredTo: { id: next.id } });
      expect(old.schedule.every((s) => s.status === 'CANCELLED')).toBe(true);
      expect(await unitStatus(w, b.unit.id)).toBe('BOOKED');
      // Only one live booking for the unit.
      const live = await w.db((tx) =>
        tx.booking.count({
          where: { unitId: b.unit.id, status: { in: ['CONFIRMED', 'AGREEMENT_SIGNED'] } },
        }),
      );
      expect(live).toBe(1);
      // Executives may not transfer.
      const exec = await w.as('exec1').send('post', `/bookings/${next.id}/transfer`, {
        customerId: w.customers.c.id,
        version: next.version,
      });
      expect(exec.status).toBe(403);
    });
  });

  describe('related records', () => {
    it('a customer with a live booking cannot be archived', async () => {
      const created = await w
        .as('owner')
        .send('post', '/customers', { fullName: 'Archive Blocked', phone: '9876501234' });
      const customerId = data<{ id: string }>(created).id;
      const b = await holdUnit(w, 'owner', w.nextUnit('p1'), { customerId });
      const res = await w.as('owner').send('post', `/customers/${customerId}/archive`);
      expect(res.status).toBe(422);
      expect(errorCode(res)).toBe('INVALID_STATE');
      await w.as('owner').send('post', `/bookings/${b.id}/release`, { version: b.version });
      expect((await w.as('owner').send('post', `/customers/${customerId}/archive`)).status).toBe(
        204,
      );
    });

    it('a unit with booking history cannot be deleted', async () => {
      const unitId = w.nextUnit('p1');
      const b = await holdUnit(w, 'owner', unitId);
      await w.as('owner').send('post', `/bookings/${b.id}/release`, { version: b.version });
      const res = await w.as('owner').send('delete', `/units/${unitId}`);
      expect(res.status).toBe(422);
      expect(errorCode(res)).toBe('INVALID_STATE');
    });
  });

  describe('access', () => {
    it('project-scoped members see and act only in their project (404 outside, 403 without the action)', async () => {
      const park = await holdUnit(w, 'owner', w.nextUnit('p2'));
      expect((await w.as('scoped').get(`/bookings/${park.id}`)).status).toBe(404);
      const outside = await w.as('scoped').send('post', '/bookings', {
        unitId: w.nextUnit('p2'),
        customerId: w.customers.a.id,
      });
      expect(outside.status).toBe(404);
      const sky = await holdUnit(w, 'scoped', w.nextUnit('p1'));
      const list = data<BookingSummaryDto[]>(await w.as('scoped').get('/bookings?pageSize=100'));
      expect(list.some((b) => b.id === sky.id)).toBe(true);
      expect(list.some((b) => b.id === park.id)).toBe(false);
      // The read-only member sees bookings but cannot act.
      expect((await w.as('reader').get(`/bookings/${park.id}`)).status).toBe(200);
      const release = await w
        .as('reader')
        .send('post', `/bookings/${park.id}/release`, { version: park.version });
      expect(release.status).toBe(403);
      // HR has no booking access at all.
      expect((await w.as('hr').get('/bookings')).status).toBe(403);
    });

    it('another organization gets 404 for every booking route', async () => {
      const b = await soldBooking(w);
      const other = w.as('otherOwner');
      expect((await other.get(`/bookings/${b.id}`)).status).toBe(404);
      expect((await other.get(`/bookings/${b.id}/quote`)).status).toBe(404);
      for (const [path, body] of [
        ['release', { version: b.version }],
        ['confirm', { paymentPlanId: w.planId, version: b.version }],
        ['decision', { decision: 'APPROVED', version: b.version }],
        ['agreement', { agreementDate: today(), version: b.version }],
        ['registration', { registrationDate: today(), version: b.version }],
        ['cancel', { reason: 'Hijack', version: b.version }],
        ['transfer', { customerId: w.customers.b.id, version: b.version }],
      ] as const) {
        expect((await other.send('post', `/bookings/${b.id}/${path}`, body)).status, path).toBe(
          404,
        );
      }
      const hold = await other.send('post', '/bookings', {
        unitId: w.nextUnit('p1'),
        customerId: w.customers.a.id,
      });
      expect(hold.status).toBe(404);
      const theirs = data<BookingSummaryDto[]>(await other.get('/bookings'));
      expect(theirs.some((x) => x.id === b.id)).toBe(false);
      expect(data<BookingDto>(await w.as('owner').get(`/bookings/${b.id}`)).version).toBe(
        b.version,
      );
    });

    it('lists filter by status, project and search, newest first, paginated', async () => {
      const b = await soldBooking(w, 'p2');
      const byNumber = data<BookingSummaryDto[]>(
        await w.as('owner').get(`/bookings?q=${b.bookingNumber}`),
      );
      expect(byNumber.map((x) => x.id)).toEqual([b.id]);
      const confirmed = data<BookingSummaryDto[]>(
        await w
          .as('owner')
          .get(`/bookings?status=CONFIRMED&projectId=${w.projects.p2}&pageSize=100`),
      );
      expect(
        confirmed.every((x) => x.status === 'CONFIRMED' && x.project.id === w.projects.p2),
      ).toBe(true);
      const page1 = await w.as('owner').get('/bookings?pageSize=2');
      const meta = (page1.body as { meta: { nextCursor: string; hasMore: boolean } }).meta;
      expect(meta.hasMore).toBe(true);
      const page2 = data<BookingSummaryDto[]>(
        await w.as('owner').get(`/bookings?pageSize=2&cursor=${meta.nextCursor}`),
      );
      const ids1 = data<BookingSummaryDto[]>(page1).map((x) => x.id);
      expect(page2.every((x) => !ids1.includes(x.id) && x.id < (ids1.at(-1) ?? ''))).toBe(true);
    });
  });

  describe('database guard', () => {
    it('the partial unique index exists and rejects a second live booking written directly', async () => {
      const idx = await ownerPrisma().$queryRaw<{ indexdef: string }[]>`
        SELECT indexdef FROM pg_indexes WHERE indexname = 'bookings_one_live_per_unit'`;
      expect(idx).toHaveLength(1);
      expect(idx[0]?.indexdef).toContain('UNIQUE');
      expect(idx[0]?.indexdef).toContain("'ON_HOLD'");

      const b = await holdUnit(w, 'owner', w.nextUnit('p1'));
      await expect(
        w.db((tx) =>
          tx.booking.create({
            data: {
              organizationId: w.orgId,
              projectId: b.project.id,
              unitId: b.unit.id,
              customerId: w.customers.b.id,
              bookingNumber: 'BKG-DIRECT',
              status: 'ON_HOLD',
              holdExpiresAt: new Date(Date.now() + 3_600_000),
              heldByMemberId: w.members.owner,
            },
            select: { id: true },
          }),
        ),
      ).rejects.toThrow();
    });
  });

  describe('second review fixes', () => {
    async function setPrice(unitId: string, body: Record<string, unknown>) {
      const unit = data<UnitDto>(await w.as('owner').get(`/units/${unitId}`));
      const res = await w.as('owner').send('put', `/units/${unitId}/pricing`, {
        basePrice: unit.basePrice,
        charges: [],
        version: unit.version,
        ...body,
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
    }

    it('the quote never reveals the floor price to members who may not see it', async () => {
      const unitId = w.nextUnit('p1');
      await setPrice(unitId, { floorPrice: '4400000' }); // base 45,00,000
      const b = await holdUnit(w, 'exec1', unitId);
      const reasons = async (person: 'exec1' | 'manager', discount: string) =>
        data<BookingQuoteDto>(
          await w.as(person).get(`/bookings/${b.id}/quote?discountAmount=${discount}`),
        ).approvalReasons;
      // Above and below the floor look the same to a sales executive …
      expect(await reasons('exec1', '50000')).toEqual(['A discount needs approval.']);
      expect(await reasons('exec1', '150000')).toEqual(['A discount needs approval.']);
      // … while the sales manager (who may approve discounts) needs no approval at all.
      expect(await reasons('manager', '150000')).toEqual([]);
    });

    it('a customer being archived cannot get a new hold at the same moment', async () => {
      const res0 = await w
        .as('owner')
        .send('post', '/customers', { fullName: 'Race Person', phone: '9877700012' });
      const customerId = data<{ id: string }>(res0).id;
      const unitId = w.nextUnit('p1');
      let hold: Promise<{ status: number }> | undefined;
      // Archive the way the customers service does: row lock, then the change.
      await withTenant(
        testPrisma(),
        { organizationId: w.orgId, userId: w.users.owner },
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM customers WHERE id = ${customerId}::uuid FOR UPDATE`;
          await tx.customer.update({ where: { id: customerId }, data: { archivedAt: new Date() } });
          hold = w
            .as('owner')
            .send('post', '/bookings', { unitId, customerId })
            .then((r) => r);
          await new Promise((resolve) => setTimeout(resolve, 500));
        },
      );
      expect((await hold!).status).toBe(422);
      expect(await unitStatus(w, unitId)).toBe('AVAILABLE');
    });

    it('names the lead only to members who may open that lead', async () => {
      const lead = await createLead(w, 'exec1', { fullName: 'Private Lead Name' });
      const converted = await w.as('exec1').send('post', `/crm/leads/${lead.id}/convert`, {
        mode: 'new',
        version: lead.version,
        customer: { fullName: 'Private Customer', phone: lead.phone },
      });
      const customerId = data<LeadDto>(converted).customer?.id;
      const b = await holdUnit(w, 'manager', w.nextUnit('p1'), { customerId, leadId: lead.id });
      expect(data<BookingDto>(await w.as('exec2').get(`/bookings/${b.id}`)).lead).toBeNull();
      expect(data<BookingDto>(await w.as('exec1').get(`/bookings/${b.id}`)).lead).toMatchObject({
        id: lead.id,
      });
    });

    it('refuses a booking amount above the price and prices too large to store (no 500)', async () => {
      const b = await holdUnit(w, 'owner', w.nextUnit('p1'));
      const tooMuch = await w.as('owner').send('post', `/bookings/${b.id}/confirm`, {
        paymentPlanId: w.planId,
        bookingAmount: '99999999999',
        version: b.version,
      });
      expect(tooMuch.status).toBe(422);
      expect(errorFields(tooMuch)).toContain('bookingAmount');

      const unitId = w.nextUnit('p2');
      await setPrice(unitId, { basePrice: '9999999999999999.99', baseGstRate: '18' });
      const huge = await holdUnit(w, 'owner', unitId);
      expect(errorCode(await w.as('owner').get(`/bookings/${huge.id}/quote`))).toBe(
        'INVALID_STATE',
      );
      const res = await w.as('owner').send('post', `/bookings/${huge.id}/confirm`, {
        paymentPlanId: w.planId,
        version: huge.version,
      });
      expect(errorCode(res)).toBe('INVALID_STATE');
    });
  });
});
