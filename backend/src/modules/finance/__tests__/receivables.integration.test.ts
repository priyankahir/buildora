import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AccountDto,
  BookingDto,
  BookingStatementDto,
  InvoiceDto,
  PaymentDto,
} from '@buildora/shared';
import { Prisma } from '../../../database/prisma.js';
import { withTenant } from '../../../database/tenant.js';
import { addMember, createUser, disconnectTestClients, testPrisma } from '../../../test/db.js';
import { hasTestDatabase, TEST_USER_HEADER, withCsrf } from '../../../test/helpers.js';
import {
  confirmBooking,
  createBookingWorld,
  holdUnit,
  soldBooking,
  type BookingWorld,
} from '../../bookings/__tests__/booking-world.js';
import { data, errorCode } from '../../crm/__tests__/crm-world.js';
import type { TenantContext } from '../../../types/context.js';
import { postBookingCancellation } from '../booking-finance.js';
import request from 'supertest';

type Who = 'owner' | 'accountant' | 'financeMgr' | 'scoped' | 'hr' | 'otherOwner';

describe.skipIf(!hasTestDatabase)('receivables: demands, payments, receipts (Phase 6.4)', () => {
  let w: BookingWorld;
  const extra: Record<string, string> = {};
  let bank: AccountDto;
  let cash: AccountDto;

  const userOf = (who: Who) =>
    who === 'accountant' || who === 'financeMgr' ? (extra[who] ?? '') : w.users[who];
  const orgOf = (who: Who) => (who === 'otherOwner' ? w.otherOrgId : w.orgId);
  const api = (who: Who) => ({
    get: (path: string) =>
      request(w.app)
        .get(`/api/v1/organization/finance${path}`)
        .set(TEST_USER_HEADER, userOf(who))
        .set('X-Organization-Id', orgOf(who)),
    post: (path: string, body: object = {}, headers: Record<string, string> = {}) => {
      let req = withCsrf(request(w.app).post(`/api/v1/organization/finance${path}`))
        .set(TEST_USER_HEADER, userOf(who))
        .set('X-Organization-Id', orgOf(who));
      for (const [k, v] of Object.entries(headers)) req = req.set(k, v);
      return req.send(body);
    },
  });

  /** Journal lines of posted/reversed entries for a source, as [account code, debit, credit]. */
  async function linesFor(sourceType: string, sourceId: string) {
    const rows = await w.db((tx) =>
      tx.journalEntryLine.findMany({
        where: { entry: { sourceType, sourceId } },
        select: { debit: true, credit: true, account: { select: { code: true } } },
        orderBy: [{ entryId: 'asc' }, { sortOrder: 'asc' }],
      }),
    );
    return rows.map((r) => [r.account.code, r.debit.toFixed(2), r.credit.toFixed(2)]);
  }

  async function assertLedgerBalanced() {
    const agg = await w.db((tx) =>
      tx.journalEntryLine.aggregate({
        where: { entry: { status: { in: ['POSTED', 'REVERSED'] } } },
        _sum: { debit: true, credit: true },
      }),
    );
    expect(agg._sum.debit?.toFixed(2)).toBe(agg._sum.credit?.toFixed(2));
  }

  /** A confirmed booking on a unit with 5% GST (4,500,000 + 225,000). */
  async function gstBooking(): Promise<BookingDto> {
    const unitId = w.nextUnit('p1');
    await w.db((tx) => tx.propertyUnit.update({ where: { id: unitId }, data: { baseGstRate: 5 } }));
    return confirmBooking(w, 'owner', await holdUnit(w, 'owner', unitId));
  }

  async function demand(
    booking: BookingDto,
    rows: number[] = [0],
    issue = true,
  ): Promise<InvoiceDto> {
    const created = await api('owner').post('/invoices', {
      bookingId: booking.id,
      scheduleItemIds: rows.map((i) => booking.schedule[i]?.id),
      dueDate: '2026-01-15',
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const draft = data<InvoiceDto>(created);
    if (!issue) return draft;
    const issued = await api('owner').post(`/invoices/${draft.id}/issue`, {
      version: draft.version,
    });
    expect(issued.status, JSON.stringify(issued.body)).toBe(200);
    return data<InvoiceDto>(issued);
  }

  async function pay(
    booking: BookingDto,
    body: Record<string, unknown>,
    who: Who = 'owner',
    key = randomUUID(),
  ) {
    return api(who).post(
      '/payments',
      {
        bookingId: booking.id,
        mode: 'NEFT',
        paymentDate: '2026-01-10',
        depositAccountId: bank.id,
        ...body,
      },
      { 'Idempotency-Key': key },
    );
  }

  beforeAll(async () => {
    w = await createBookingWorld();
    for (const [who, role] of [
      ['accountant', 'ACCOUNTANT'],
      ['financeMgr', 'FINANCE_MANAGER'],
    ] as const) {
      const user = await createUser(`Finance ${who}`);
      await addMember(w.orgId, w.users.owner, user.id, [role]);
      extra[who] = user.id;
    }
    const accounts = data<AccountDto[]>(await api('owner').get('/deposit-accounts'));
    const find = (key: string) => {
      const account = accounts.find((a) => a.systemKey === key);
      if (!account) throw new Error(`No ${key} account`);
      return account;
    };
    bank = find('BANK');
    cash = find('CASH');
  }, 240_000);

  afterAll(async () => {
    await disconnectTestClients();
  });

  describe('demands', () => {
    it('drafts, issues (gapless DN number, instalment DEMANDED) and posts the receivable', async () => {
      const booking = await gstBooking();
      const draft = await demand(booking, [0], false);
      expect(draft).toMatchObject({
        status: 'DRAFT',
        invoiceNumber: null,
        subtotal: '450000.00',
        gstAmount: '22500.00',
        total: '472500.00',
      });
      const issued = await api('owner').post(`/invoices/${draft.id}/issue`, {
        version: draft.version,
      });
      expect(issued.status).toBe(200);
      const inv = data<InvoiceDto>(issued);
      expect(inv.invoiceNumber).toMatch(/^DN-\d{5}$/);
      expect(inv.status).toBe('ISSUED');
      expect(await linesFor('INVOICE', inv.id)).toEqual([
        ['1300', '472500.00', '0.00'],
        ['2100', '0.00', '450000.00'],
        ['2200', '0.00', '22500.00'],
      ]);
      const sched = await w.db((tx) =>
        tx.bookingScheduleItem.findFirstOrThrow({
          where: { id: booking.schedule[0]?.id },
          select: { status: true },
        }),
      );
      expect(sched.status).toBe('DEMANDED');
      // The same instalment cannot be demanded twice.
      const again = await api('owner').post('/invoices', {
        bookingId: booking.id,
        scheduleItemIds: [booking.schedule[0]?.id],
        dueDate: '2026-02-01',
      });
      expect(again.status).toBe(422);
      // Future issue dates are refused.
      const d2 = await demand(booking, [1], false);
      const future = await api('owner').post(`/invoices/${d2.id}/issue`, {
        version: d2.version,
        issueDate: '2999-01-01',
      });
      expect(future.status).toBe(422);
      await assertLedgerBalanced();
    });

    it('cancelling an issued demand reverses its posting and frees the instalment', async () => {
      const booking = await soldBooking(w);
      const inv = await demand(booking);
      const res = await api('owner').post(`/invoices/${inv.id}/cancel`, {
        reason: 'Wrong amount',
        version: inv.version,
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(data<InvoiceDto>(res).status).toBe('CANCELLED');
      const entries = await w.db((tx) =>
        tx.journalEntry.findMany({
          where: { sourceId: inv.id },
          select: { status: true, sourceType: true, reversalOfId: true },
          orderBy: { id: 'asc' },
        }),
      );
      expect(entries.map((e) => [e.sourceType, e.status])).toEqual([
        ['INVOICE', 'REVERSED'],
        ['INVOICE_CANCEL', 'POSTED'],
      ]);
      const redo = await demand(booking);
      expect(redo.status).toBe('ISSUED');
      await assertLedgerBalanced();
    });

    it('demands need a sold booking; a held booking is refused', async () => {
      const held = await holdUnit(w, 'owner', w.nextUnit('p1'));
      const res = await api('owner').post('/invoices', {
        bookingId: held.id,
        scheduleItemIds: [randomUUID()],
        dueDate: '2026-01-15',
      });
      expect(res.status).toBe(422);
      expect(errorCode(res)).toBe('INVALID_STATE');
    });
  });

  describe('payments', () => {
    it('records a cleared payment: allocation oldest-first, receipt, posting; unallocated rest', async () => {
      const booking = await gstBooking();
      const first = await demand(booking, [0]);
      const res = await pay(booking, { amount: '500000' });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      const p = data<PaymentDto>(res);
      expect(p).toMatchObject({
        status: 'CLEARED',
        allocatedAmount: '472500.00',
        unallocatedAmount: '27500.00',
      });
      expect(p.paymentNumber).toMatch(/^PAY-\d{5}$/);
      expect(p.receipt?.receiptNumber).toMatch(/^RCT-\d{5}$/);
      expect(await linesFor('PAYMENT', p.id)).toEqual([
        ['1200', '500000.00', '0.00'],
        ['1300', '0.00', '472500.00'],
        ['2150', '0.00', '27500.00'],
      ]);
      const inv = data<InvoiceDto>(await api('owner').get(`/invoices/${first.id}`));
      expect(inv).toMatchObject({ status: 'PAID', paidAmount: '472500.00', outstanding: '0.00' });
      const sched = await w.db((tx) =>
        tx.bookingScheduleItem.findFirstOrThrow({
          where: { id: booking.schedule[0]?.id },
          select: { status: true, paidAmount: true },
        }),
      );
      expect([sched.status, sched.paidAmount.toFixed(2)]).toEqual(['PAID', '472500.00']);

      const st = data<BookingStatementDto>(
        await api('owner').get(`/bookings/${booking.id}/statement`),
      );
      expect(st).toMatchObject({
        agreementValue: '4725000.00',
        demanded: '472500.00',
        received: '500000.00',
        unallocated: '27500.00',
        outstanding: '0.00',
        balanceToCollect: '4225000.00',
      });
      await assertLedgerBalanced();
    });

    it('is idempotent: a retry and 5 parallel requests with one key record one payment', async () => {
      const booking = await soldBooking(w);
      await demand(booking);
      const key = randomUUID();
      const a = await pay(booking, { amount: '1000' }, 'owner', key);
      const b = await pay(booking, { amount: '1000' }, 'owner', key);
      expect([a.status, b.status]).toEqual([201, 200]);
      expect(data<PaymentDto>(b).id).toBe(data<PaymentDto>(a).id);
      const conflict = await pay(booking, { amount: '2000' }, 'owner', key);
      expect(conflict.status).toBe(409);

      const key2 = randomUUID();
      const results = await Promise.all(
        Array.from({ length: 5 }, () => pay(booking, { amount: '700' }, 'owner', key2)),
      );
      expect(results.map((r) => r.status).sort()).toEqual([200, 200, 200, 200, 201]);
      expect(new Set(results.map((r) => data<PaymentDto>(r).id)).size).toBe(1);
      const count = await w.db((tx) => tx.payment.count({ where: { idempotencyKey: key2 } }));
      expect(count).toBe(1);
      // Missing key → 422.
      const missing = await api('owner').post('/payments', {
        bookingId: booking.id,
        amount: '1',
        mode: 'CASH',
        paymentDate: '2026-01-10',
        depositAccountId: cash.id,
      });
      expect(missing.status).toBe(422);
    });

    it('explicit allocations; over-allocation and non-deposit accounts are refused', async () => {
      const booking = await soldBooking(w);
      const inv = await demand(booking, [0]);
      const over = await pay(booking, {
        amount: '100',
        allocations: [{ invoiceId: inv.id, amount: '200' }],
      });
      expect(over.status).toBe(422);
      const tooMuch = await pay(booking, {
        amount: '500000',
        allocations: [{ invoiceId: inv.id, amount: '460000' }],
      });
      expect(tooMuch.status).toBe(422);
      const accounts = await w.db((tx) =>
        tx.account.findFirstOrThrow({
          where: { systemKey: 'CUSTOMER_ADVANCE' },
          select: { id: true },
        }),
      );
      const bad = await pay(booking, { amount: '100', depositAccountId: accounts.id });
      expect(bad.status).toBe(422);
      const ok = await pay(booking, {
        amount: '1000',
        allocations: [{ invoiceId: inv.id, amount: '400' }],
      });
      expect(ok.status).toBe(201);
      expect(data<PaymentDto>(ok)).toMatchObject({
        allocatedAmount: '400.00',
        unallocatedAmount: '600.00',
      });
      const after = data<InvoiceDto>(await api('owner').get(`/invoices/${inv.id}`));
      expect(after).toMatchObject({ status: 'PARTIALLY_PAID', paidAmount: '400.00' });
    });

    it('parallel payments with different keys never over-allocate a demand', async () => {
      // Explicit: 6 simultaneous payments each claim the whole demand → exactly one wins.
      const booking = await soldBooking(w);
      const inv = await demand(booking, [0]);
      const explicit = await Promise.all(
        Array.from({ length: 6 }, () =>
          pay(booking, {
            amount: inv.total,
            allocations: [{ invoiceId: inv.id, amount: inv.total }],
          }),
        ),
      );
      expect(explicit.map((r) => r.status).sort()).toEqual([201, 422, 422, 422, 422, 422]);
      const paid = data<InvoiceDto>(await api('owner').get(`/invoices/${inv.id}`));
      expect(paid).toMatchObject({ status: 'PAID', paidAmount: inv.total, outstanding: '0.00' });

      // Automatic: 6 simultaneous payments of half the demand each → all recorded, the demand
      // is paid exactly once and the rest stays unallocated on the booking.
      const second = await demand(booking, [1]);
      const half = new Prisma.Decimal(second.total).div(2).toFixed(2);
      const auto = await Promise.all(
        Array.from({ length: 6 }, () => pay(booking, { amount: half })),
      );
      expect(auto.every((r) => r.status === 201)).toBe(true);
      const allocated = auto.reduce(
        (sum, r) => sum.plus(data<PaymentDto>(r).allocatedAmount),
        new Prisma.Decimal(0),
      );
      expect(allocated.toFixed(2)).toBe(new Prisma.Decimal(second.total).toFixed(2));
      const after = data<InvoiceDto>(await api('owner').get(`/invoices/${second.id}`));
      expect(after).toMatchObject({ status: 'PAID', paidAmount: second.total });
      const active = await w.db((tx) =>
        tx.paymentAllocation.aggregate({
          where: { invoiceId: second.id, reversedAt: null },
          _sum: { amount: true },
        }),
      );
      expect(active._sum.amount?.toFixed(2)).toBe(new Prisma.Decimal(second.total).toFixed(2));
      await assertLedgerBalanced();
    });

    it('cheque: recorded (not cleared) → cleared (receipt + posting) → bounced (all undone)', async () => {
      const booking = await soldBooking(w);
      const inv = await demand(booking);
      const cleared = await pay(booking, { amount: '450000', mode: 'CHEQUE', cleared: true });
      expect(cleared.status).toBe(422);
      const res = await pay(booking, {
        amount: '450000',
        mode: 'CHEQUE',
        referenceNumber: '000123',
      });
      expect(res.status).toBe(201);
      const p = data<PaymentDto>(res);
      expect(p).toMatchObject({ status: 'RECORDED', receipt: null });
      expect(await linesFor('PAYMENT', p.id)).toEqual([]);
      expect(data<InvoiceDto>(await api('owner').get(`/invoices/${inv.id}`)).status).toBe('PAID');

      const early = await api('owner').post(`/payments/${p.id}/clear`, {
        clearedDate: '2026-01-01',
        version: p.version,
      });
      expect(early.status).toBe(422);
      const clr = await api('owner').post(`/payments/${p.id}/clear`, {
        clearedDate: '2026-01-12',
        version: p.version,
      });
      expect(clr.status, JSON.stringify(clr.body)).toBe(200);
      const c = data<PaymentDto>(clr);
      expect(c.status).toBe('CLEARED');
      expect(c.receipt?.receiptNumber).toMatch(/^RCT-/);

      const bnc = await api('owner').post(`/payments/${p.id}/bounce`, {
        bouncedDate: '2026-01-14',
        reason: 'Insufficient funds',
        version: c.version,
      });
      expect(bnc.status, JSON.stringify(bnc.body)).toBe(200);
      expect(data<PaymentDto>(bnc)).toMatchObject({ status: 'BOUNCED', allocatedAmount: '0.00' });
      expect(data<InvoiceDto>(await api('owner').get(`/invoices/${inv.id}`))).toMatchObject({
        status: 'ISSUED',
        paidAmount: '0.00',
      });
      const sched = await w.db((tx) =>
        tx.bookingScheduleItem.findFirstOrThrow({
          where: { id: booking.schedule[0]?.id },
          select: { status: true, paidAmount: true },
        }),
      );
      expect([sched.status, sched.paidAmount.toFixed(2)]).toEqual(['DEMANDED', '0.00']);
      const entries = await w.db((tx) =>
        tx.journalEntry.findMany({
          where: { sourceId: p.id },
          select: { sourceType: true, status: true },
          orderBy: { id: 'asc' },
        }),
      );
      expect(entries.map((e) => [e.sourceType, e.status])).toEqual([
        ['PAYMENT', 'REVERSED'],
        ['PAYMENT_REVERSAL', 'POSTED'],
      ]);
      await assertLedgerBalanced();
    });

    it('reversal needs finance.payment.reverse and someone other than the recorder', async () => {
      const booking = await soldBooking(w);
      await demand(booking);
      const p = data<PaymentDto>(await pay(booking, { amount: '1000' }, 'financeMgr'));
      const self = await api('financeMgr').post(`/payments/${p.id}/reverse`, {
        reason: 'Duplicate',
        version: p.version,
      });
      expect(self.status).toBe(403);
      const acc = await api('accountant').post(`/payments/${p.id}/reverse`, {
        reason: 'Duplicate',
        version: p.version,
      });
      expect(acc.status).toBe(403);
      const ok = await api('owner').post(`/payments/${p.id}/reverse`, {
        reason: 'Duplicate entry',
        version: p.version,
      });
      expect(ok.status, JSON.stringify(ok.body)).toBe(200);
      expect(data<PaymentDto>(ok).status).toBe('REVERSED');
      await assertLedgerBalanced();
    });
  });

  describe('booking cancellation hook', () => {
    it('reverses open demands, moves paid money to refunds and charges; balanced', async () => {
      const booking = await gstBooking();
      const inv = await demand(booking, [0, 1]); // 10% + 40% → 2,362,500 incl. GST
      expect(inv.total).toBe('2362500.00');
      await pay(booking, { amount: '1000000' }); // partly paid
      const ctx = {
        organizationId: w.orgId,
        userId: w.users.owner,
        memberId: w.members.owner,
        memberName: 'Owner',
        permissions: new Set(),
        projectPermissions: new Map(),
        requestId: null,
        ip: null,
        userAgent: null,
      } as unknown as TenantContext;
      const result = await withTenant(testPrisma(), ctx, (tx) =>
        postBookingCancellation(tx, ctx, booking.id, { deductionAmount: '100000' }),
      );
      expect(result.amountPaid.toFixed(2)).toBe('1000000.00');
      expect(result.refundAmount.toFixed(2)).toBe('900000.00');
      const lines = await linesFor('BOOKING_CANCEL', booking.id);
      const sum = (code: string, side: 1 | 2) =>
        lines
          .filter((l) => l[0] === code)
          .reduce((s, l) => s.plus(new Prisma.Decimal(l[side] ?? '0')), new Prisma.Decimal(0));
      expect(sum('2300', 2).toFixed(2)).toBe('900000.00');
      expect(sum('4200', 2).toFixed(2)).toBe('100000.00');
      expect(sum('1300', 2).toFixed(2)).toBe('1362500.00'); // unpaid receivable cleared
      const after = await w.db((tx) =>
        tx.invoice.findFirstOrThrow({ where: { id: inv.id }, select: { status: true } }),
      );
      expect(after.status).toBe('CANCELLED');
      // Receivable, advance and GST for this booking net to zero; refunds + charges = paid.
      const net = await w.db((tx) =>
        tx.journalEntryLine.groupBy({
          by: ['accountId'],
          where: { bookingId: booking.id },
          _sum: { debit: true, credit: true },
        }),
      );
      const codes = await w.db((tx) => tx.account.findMany({ select: { id: true, code: true } }));
      const balance = Object.fromEntries(
        net.map((n) => [
          codes.find((c) => c.id === n.accountId)?.code,
          (n._sum.debit ?? new Prisma.Decimal(0)).minus(n._sum.credit ?? 0).toFixed(2),
        ]),
      );
      expect(balance['1300']).toBe('0.00');
      expect(balance['2100']).toBe('0.00');
      expect(balance['2200']).toBe('0.00');
      expect(balance['2150'] ?? '0.00').toBe('0.00');
      await assertLedgerBalanced();
    });

    it('the booking endpoints use it: cancel settles money, transfer waits for open demands', async () => {
      const booking = await gstBooking();
      const paidDemand = await demand(booking, [0]); // 472,500
      const openDemand = await demand(booking, [1]); // unpaid
      // 500,000 settles the first demand exactly; 27,500 stays unallocated on the booking.
      await pay(booking, {
        amount: '500000',
        allocations: [{ invoiceId: paidDemand.id, amount: paidDemand.total }],
      });
      const current = async () =>
        data<BookingDto>(await w.as('owner').get(`/bookings/${booking.id}`));

      const transfer = await w.as('owner').send('post', `/bookings/${booking.id}/transfer`, {
        customerId: w.customers.b.id,
        version: (await current()).version,
      });
      expect(transfer.status).toBe(422);
      expect(errorCode(transfer)).toBe('INVALID_STATE');

      // The amount paid includes the unallocated advance: 500,000, not 472,500.
      const tooMuch = await w.as('owner').send('post', `/bookings/${booking.id}/cancel`, {
        reason: 'Customer withdrew',
        deductionAmount: '500000.01',
        version: (await current()).version,
      });
      expect(tooMuch.status).toBe(422);
      const res = await w.as('owner').send('post', `/bookings/${booking.id}/cancel`, {
        reason: 'Customer withdrew',
        deductionAmount: '50000',
        version: (await current()).version,
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(data<BookingDto>(res).cancellation).toMatchObject({
        amountPaid: '500000.00',
        deductionAmount: '50000.00',
        refundAmount: '450000.00',
      });
      const statuses = await w.db((tx) =>
        tx.invoice.findMany({
          where: { id: { in: [paidDemand.id, openDemand.id] } },
          select: { id: true, status: true },
        }),
      );
      expect(Object.fromEntries(statuses.map((s) => [s.id, s.status]))).toEqual({
        [paidDemand.id]: 'PAID',
        [openDemand.id]: 'CANCELLED',
      });
      const lines = await linesFor('BOOKING_CANCEL', booking.id);
      expect(lines).toContainEqual(['2300', '0.00', '450000.00']);
      expect(lines).toContainEqual(['4200', '0.00', '50000.00']);
      expect(lines).toContainEqual(['2150', '27500.00', '0.00']);
      await assertLedgerBalanced();

      // A cheque awaiting clearance blocks cancellation (and the whole cancel rolls back).
      const other = await soldBooking(w);
      const cheque = await pay(other, { amount: '1000', mode: 'CHEQUE', referenceNumber: '42' });
      expect(data<PaymentDto>(cheque).status).toBe('RECORDED');
      const blocked = await w.as('owner').send('post', `/bookings/${other.id}/cancel`, {
        reason: 'Customer withdrew',
        version: other.version,
      });
      expect(blocked.status).toBe(422);
      expect(errorCode(blocked)).toBe('INVALID_STATE');
      const still = data<BookingDto>(await w.as('owner').get(`/bookings/${other.id}`));
      expect(still.status).toBe(other.status);
    });
  });

  describe('access', () => {
    it('project-scoped members and other organizations', async () => {
      const booking = await soldBooking(w, 'p2'); // the scoped salesperson works only in p1
      const inv = await demand(booking);
      expect((await api('scoped').get(`/invoices/${inv.id}`)).status).toBe(404);
      expect((await api('hr').get('/invoices')).status).toBe(403);
      expect((await api('otherOwner').get(`/invoices/${inv.id}`)).status).toBe(404);
      expect((await api('otherOwner').get(`/bookings/${booking.id}/statement`)).status).toBe(404);
      const other = await api('otherOwner').post(
        '/payments',
        {
          bookingId: booking.id,
          amount: '1',
          mode: 'CASH',
          paymentDate: '2026-01-10',
          depositAccountId: cash.id,
        },
        { 'Idempotency-Key': randomUUID() },
      );
      expect(other.status).toBe(422); // booking unknown in that organization
      // The accountant may record but not cancel demands.
      expect(
        (
          await api('accountant').post(`/invoices/${inv.id}/cancel`, {
            reason: 'xx test',
            version: inv.version,
          })
        ).status,
      ).toBe(403);
      const list = await api('accountant').get(`/invoices?bookingId=${booking.id}`);
      expect(data<InvoiceDto[]>(list).map((i) => i.id)).toEqual([inv.id]);
    });

    it('audit records never contain the customer phone', async () => {
      const rows = await w.db((tx) =>
        tx.auditLog.findMany({
          where: { entityType: { in: ['invoice', 'payment'] } },
          select: { before: true, after: true, entityLabel: true },
        }),
      );
      expect(rows.length).toBeGreaterThan(0);
      const text = JSON.stringify(rows);
      for (const c of Object.values(w.customers)) expect(text).not.toContain(c.phone);
    });
  });
});
