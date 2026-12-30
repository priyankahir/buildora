import request from 'supertest';
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AccountDto,
  FiscalYearDto,
  JournalEntryDto,
  LedgerDto,
  TrialBalanceDto,
} from '@buildora/shared';
import { SYSTEM_ACCOUNTS } from '@buildora/shared';
import { withTenant, type TenantTx } from '../../../database/tenant.js';
import {
  addMember,
  buildDbTestApp,
  createOrganization,
  createUser,
  disconnectTestClients,
  testPrisma,
} from '../../../test/db.js';
import { hasTestDatabase, TEST_USER_HEADER, withCsrf } from '../../../test/helpers.js';

type Person = 'owner' | 'fm' | 'fm2' | 'acct' | 'sales' | 'other';

const data = <T>(res: Response & { body: { data?: T } }): T => res.body.data as T;
const code = (res: Response) => (res.body as { error?: { code?: string } }).error?.code;
const fields = (res: Response) =>
  ((res.body as { error?: { details?: { field: string }[] } }).error?.details ?? []).map(
    (d) => d.field,
  );

/** Phase 6.4 ledger: chart of accounts, fiscal years, manual journals, reports, DB guards. */
describe.skipIf(!hasTestDatabase)('finance ledger (API + database)', () => {
  const app = buildDbTestApp();
  const users = {} as Record<Person, string>;
  let orgId = '';
  let otherOrgId = '';
  let chart: Record<string, AccountDto> = {};

  const as = (person: Person) => {
    const org = person === 'other' ? otherOrgId : orgId;
    return {
      get: (path: string) =>
        request(app)
          .get(`/api/v1/organization/finance${path}`)
          .set(TEST_USER_HEADER, users[person])
          .set('X-Organization-Id', org),
      send: (method: 'post' | 'put', path: string, body: object = {}) =>
        withCsrf(request(app)[method](`/api/v1/organization/finance${path}`))
          .set(TEST_USER_HEADER, users[person])
          .set('X-Organization-Id', org)
          .send(body),
    };
  };
  const db = <T>(fn: (tx: TenantTx) => Promise<T>) =>
    withTenant(testPrisma(), { organizationId: orgId, userId: users.owner }, fn);

  const acc = (key: string) => {
    const a = chart[key];
    if (!a) throw new Error(`no account ${key}`);
    return a.id;
  };

  async function draft(
    person: Person,
    lines: { accountId: string; debit?: string; credit?: string }[],
    entryDate = '2026-12-01',
    narration = 'Test entry',
  ): Promise<JournalEntryDto> {
    const res = await as(person).send('post', '/journals', { entryDate, narration, lines });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return data<JournalEntryDto>(res);
  }

  async function posted(
    lines: { accountId: string; debit?: string; credit?: string }[],
    entryDate = '2026-12-01',
    narration = 'Posted entry',
  ): Promise<JournalEntryDto> {
    const d = await draft('acct', lines, entryDate, narration);
    const res = await as('fm').send('post', `/journals/${d.id}/post`, { version: d.version });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return data<JournalEntryDto>(res);
  }

  beforeAll(async () => {
    users.owner = (await createUser('Ledger Owner')).id;
    users.other = (await createUser('Other Owner')).id;
    orgId = (await createOrganization(users.owner, 'Ledger Builders')).id;
    otherOrgId = (await createOrganization(users.other, 'Other Ledger')).id;
    const roles = {
      fm: 'FINANCE_MANAGER',
      fm2: 'FINANCE_MANAGER',
      acct: 'ACCOUNTANT',
      sales: 'SALES_EXECUTIVE',
    } as const;
    for (const [person, role] of Object.entries(roles) as [
      Person,
      (typeof roles)[keyof typeof roles],
    ][]) {
      users[person] = (await createUser(`Ledger ${person}`)).id;
      await addMember(orgId, users.owner, users[person], [role]);
    }
  }, 120_000);

  afterAll(async () => {
    await disconnectTestClients();
  });

  describe('chart of accounts', () => {
    it('creates the system chart once, even on parallel first requests', async () => {
      const results = await Promise.all(Array.from({ length: 5 }, () => as('fm').get('/accounts')));
      for (const r of results) expect(r.status, JSON.stringify(r.body)).toBe(200);
      const accounts = data<AccountDto[]>(results[0]!);
      const system = accounts.filter((a) => a.systemKey);
      expect(system).toHaveLength(Object.keys(SYSTEM_ACCOUNTS).length);
      chart = Object.fromEntries(system.map((a) => [a.systemKey as string, a]));
      expect(chart['BANK']).toMatchObject({ code: '1200', type: 'ASSET', isDepositAccount: true });
      const again = data<AccountDto[]>(await as('acct').get('/accounts'));
      expect(again.filter((a) => a.systemKey)).toHaveLength(Object.keys(SYSTEM_ACCOUNTS).length);
    });

    it('managing accounts: unique codes, parent rules, system account protections', async () => {
      const created = await as('fm').send('post', '/accounts', {
        code: '1210',
        name: 'HDFC current account',
        type: 'ASSET',
        parentId: acc('BANK'),
        isDepositAccount: true,
      });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      const hdfc = data<AccountDto>(created);
      chart['HDFC'] = hdfc;

      const dup = await as('fm').send('post', '/accounts', {
        code: '1210',
        name: 'Dup',
        type: 'ASSET',
      });
      expect(dup.status).toBe(422);
      expect(fields(dup)).toContain('code');

      const wrongParent = await as('fm').send('post', '/accounts', {
        code: '5900',
        name: 'Odd',
        type: 'EXPENSE',
        parentId: acc('BANK'),
      });
      expect(fields(wrongParent)).toContain('parentId');

      // A parent cannot become its own descendant.
      const bank = chart['BANK']!;
      const cycle = await as('fm').send('put', `/accounts/${bank.id}`, {
        code: bank.code,
        name: bank.name,
        type: 'ASSET',
        parentId: hdfc.id,
        isDepositAccount: true,
        isActive: true,
        version: bank.version,
      });
      expect(fields(cycle)).toContain('parentId');

      // System accounts: renamable, but never retyped or deactivated.
      const renamed = await as('fm').send('put', `/accounts/${bank.id}`, {
        code: bank.code,
        name: 'Main bank',
        type: 'ASSET',
        parentId: null,
        isDepositAccount: true,
        isActive: true,
        version: bank.version,
      });
      expect(renamed.status, JSON.stringify(renamed.body)).toBe(200);
      chart['BANK'] = data<AccountDto>(renamed);
      const deactivate = await as('fm').send('put', `/accounts/${bank.id}`, {
        ...chart['BANK'],
        isActive: false,
      });
      expect(fields(deactivate)).toContain('isActive');
      const retype = await as('fm').send('put', `/accounts/${bank.id}`, {
        ...chart['BANK'],
        type: 'LIABILITY',
      });
      expect(fields(retype)).toContain('type');
      const stale = await as('fm').send('put', `/accounts/${bank.id}`, {
        ...chart['BANK'],
        version: 1,
      });
      expect(stale.status).toBe(409);

      // The accountant may read the chart but not change it; sales may not even read it.
      expect(
        (await as('acct').send('post', '/accounts', { code: '9', name: 'No', type: 'ASSET' }))
          .status,
      ).toBe(403);
      expect((await as('sales').get('/accounts')).status).toBe(403);
    });
  });

  describe('manual journals', () => {
    it('draft → post (by someone else) → reverse; JV numbers are gapless', async () => {
      const d = await draft('acct', [
        { accountId: acc('BANK'), debit: '50000.00' },
        { accountId: acc('OWNERS_EQUITY'), credit: '50000' },
      ]);
      expect(d).toMatchObject({ status: 'DRAFT', entryNumber: null, totalDebit: '50000.00' });

      // The author cannot post their own entry; the accountant may not post at all.
      const own = await as('fm').send('post', '/journals', {
        entryDate: '2026-12-02',
        narration: 'FM own entry',
        lines: [
          { accountId: acc('BANK'), debit: '10' },
          { accountId: acc('OWNERS_EQUITY'), credit: '10' },
        ],
      });
      const ownEntry = data<JournalEntryDto>(own);
      const self = await as('fm').send('post', `/journals/${ownEntry.id}/post`, {
        version: ownEntry.version,
      });
      expect(self.status).toBe(403);
      expect(
        (await as('acct').send('post', `/journals/${d.id}/post`, { version: d.version })).status,
      ).toBe(403);

      const p1 = await as('fm').send('post', `/journals/${d.id}/post`, { version: d.version });
      expect(p1.status, JSON.stringify(p1.body)).toBe(200);
      const first = data<JournalEntryDto>(p1);
      expect(first.status).toBe('POSTED');
      expect(first.entryNumber).toMatch(/^JV-\d{6}$/);
      const p2 = data<JournalEntryDto>(
        await as('fm2').send('post', `/journals/${ownEntry.id}/post`, {
          version: ownEntry.version,
        }),
      );
      const n = (e: JournalEntryDto) => Number(e.entryNumber?.slice(3));
      expect(n(p2)).toBe(n(first) + 1);

      // Posted entries cannot be edited or posted again.
      const edit = await as('fm').send('put', `/journals/${first.id}`, {
        entryDate: '2026-12-01',
        narration: 'Changed',
        lines: [
          { accountId: acc('BANK'), debit: '1' },
          { accountId: acc('OWNERS_EQUITY'), credit: '1' },
        ],
        version: first.version,
      });
      expect(code(edit)).toBe('INVALID_STATE');

      const rev = await as('fm').send('post', `/journals/${first.id}/reverse`, {
        reason: 'Entered twice',
        entryDate: '2026-12-03',
        version: first.version,
      });
      expect(rev.status, JSON.stringify(rev.body)).toBe(200);
      const reversal = data<JournalEntryDto>(rev);
      expect(reversal).toMatchObject({
        status: 'POSTED',
        sourceType: 'REVERSAL',
        reversalOf: { id: first.id },
      });
      expect(n(reversal)).toBe(n(p2) + 1);
      expect(reversal.lines.map((l) => [l.account.id, l.debit, l.credit])).toEqual([
        [acc('BANK'), '0.00', '50000.00'],
        [acc('OWNERS_EQUITY'), '50000.00', '0.00'],
      ]);
      const original = data<JournalEntryDto>(await as('acct').get(`/journals/${first.id}`));
      expect(original).toMatchObject({ status: 'REVERSED', reversedBy: { id: reversal.id } });
      expect(
        code(
          await as('fm').send('post', `/journals/${first.id}/reverse`, {
            reason: 'again',
            version: original.version,
          }),
        ),
      ).toBe('INVALID_STATE');
      // The accountant cannot reverse.
      expect(
        (
          await as('acct').send('post', `/journals/${p2.id}/reverse`, {
            reason: 'nope',
            version: p2.version,
          })
        ).status,
      ).toBe(403);
    });

    it('refuses unbalanced, one-sided and zero entries', async () => {
      const bad = [
        [
          { accountId: acc('BANK'), debit: '100' },
          { accountId: acc('OWNERS_EQUITY'), credit: '90' },
        ],
        [
          { accountId: acc('BANK'), debit: '100', credit: '100' },
          { accountId: acc('OWNERS_EQUITY'), credit: '100' },
        ],
        [
          { accountId: acc('BANK'), debit: '0' },
          { accountId: acc('OWNERS_EQUITY'), credit: '0' },
        ],
        [{ accountId: acc('BANK'), debit: '100' }],
      ];
      for (const lines of bad) {
        const res = await as('acct').send('post', '/journals', {
          entryDate: '2026-12-01',
          narration: 'Bad entry',
          lines,
        });
        expect(res.status, JSON.stringify(lines)).toBe(422);
      }
      // An unknown (or other organization's) account.
      const foreign = await as('acct').send('post', '/journals', {
        entryDate: '2026-12-01',
        narration: 'Foreign',
        lines: [
          { accountId: '01900000-0000-7000-8000-000000000001', debit: '5' },
          { accountId: acc('OWNERS_EQUITY'), credit: '5' },
        ],
      });
      expect(code(foreign)).toBe('INVALID_STATE');
    });

    it('drafts can be changed by their author (or a poster), with optimistic locking', async () => {
      const d = await draft('acct', [
        { accountId: acc('BANK'), debit: '10' },
        { accountId: acc('OWNERS_EQUITY'), credit: '10' },
      ]);
      const body = {
        entryDate: '2026-12-05',
        narration: 'Corrected',
        lines: [
          { accountId: acc('CASH'), debit: '20' },
          { accountId: acc('OWNERS_EQUITY'), credit: '20' },
        ],
      };
      const ok = await as('acct').send('put', `/journals/${d.id}`, { ...body, version: d.version });
      expect(ok.status, JSON.stringify(ok.body)).toBe(200);
      expect(data<JournalEntryDto>(ok)).toMatchObject({
        narration: 'Corrected',
        totalDebit: '20.00',
        version: 2,
      });
      expect(
        (await as('acct').send('put', `/journals/${d.id}`, { ...body, version: 1 })).status,
      ).toBe(409);
      expect(
        (await as('fm').send('put', `/journals/${d.id}`, { ...body, version: 2 })).status,
      ).toBe(200);
    });

    it('lists with filters and keyset paging', async () => {
      const page1 = await as('acct').get('/journals?status=POSTED,REVERSED&pageSize=2');
      expect(page1.status).toBe(200);
      const meta = (page1.body as { meta: { nextCursor: string | null; hasMore: boolean } }).meta;
      expect(data<JournalEntryDto[]>(page1)).toHaveLength(2);
      expect(meta.hasMore).toBe(true);
      const page2 = data<JournalEntryDto[]>(
        await as('acct').get(
          `/journals?status=POSTED,REVERSED&pageSize=2&cursor=${meta.nextCursor}`,
        ),
      );
      const ids1 = data<JournalEntryDto[]>(page1).map((e) => e.id);
      expect(page2.some((e) => ids1.includes(e.id))).toBe(false);
      const byAccount = data<JournalEntryDto[]>(
        await as('acct').get(`/journals?accountId=${acc('CASH')}`),
      );
      expect(byAccount.every((e) => e.lines.some((l) => l.account.id === acc('CASH')))).toBe(true);
    });
  });

  describe('fiscal years', () => {
    it('creates the current year from the April start month', async () => {
      const years = data<FiscalYearDto[]>(await as('acct').get('/fiscal-years'));
      expect(years.find((y) => y.label === 'FY 2026-27')).toMatchObject({
        startDate: '2026-04-01',
        endDate: '2027-03-31',
        status: 'OPEN',
      });
    });

    it('closing: refused with drafts dated inside; afterwards nothing posts into it', async () => {
      await posted(
        [
          { accountId: acc('CASH'), debit: '100' },
          { accountId: acc('OWNERS_EQUITY'), credit: '100' },
        ],
        '2024-05-10',
        'Old year entry',
      );
      const pending = await draft(
        'acct',
        [
          { accountId: acc('CASH'), debit: '7' },
          { accountId: acc('OWNERS_EQUITY'), credit: '7' },
        ],
        '2024-06-01',
      );
      const year = data<FiscalYearDto[]>(await as('fm').get('/fiscal-years')).find(
        (y) => y.label === 'FY 2024-25',
      );
      expect(year).toBeDefined();
      expect((await as('acct').send('post', `/fiscal-years/${year!.id}/close`)).status).toBe(403);
      expect(code(await as('fm').send('post', `/fiscal-years/${year!.id}/close`))).toBe(
        'INVALID_STATE',
      );

      // Re-date the draft out of the year, then close.
      const moved = await as('acct').send('put', `/journals/${pending.id}`, {
        entryDate: '2026-12-10',
        narration: 'Moved',
        lines: [
          { accountId: acc('CASH'), debit: '7' },
          { accountId: acc('OWNERS_EQUITY'), credit: '7' },
        ],
        version: pending.version,
      });
      expect(moved.status).toBe(200);
      const closed = await as('fm').send('post', `/fiscal-years/${year!.id}/close`);
      expect(closed.status, JSON.stringify(closed.body)).toBe(200);
      expect(data<FiscalYearDto>(closed)).toMatchObject({ status: 'CLOSED' });
      expect(code(await as('fm').send('post', `/fiscal-years/${year!.id}/close`))).toBe(
        'INVALID_STATE',
      );

      const late = await draft(
        'acct',
        [
          { accountId: acc('CASH'), debit: '3' },
          { accountId: acc('OWNERS_EQUITY'), credit: '3' },
        ],
        '2024-07-01',
      );
      const res = await as('fm').send('post', `/journals/${late.id}/post`, {
        version: late.version,
      });
      expect(code(res)).toBe('INVALID_STATE');
      expect(JSON.stringify(res.body)).toContain('FY 2024-25');
    });
  });

  describe('reports', () => {
    it('trial balance and account ledger', async () => {
      // A small fresh set of movements on a dedicated account.
      const created = await as('fm').send('post', '/accounts', {
        code: '5150',
        name: 'Site expenses',
        type: 'EXPENSE',
      });
      const site = data<AccountDto>(created);
      await posted(
        [
          { accountId: site.id, debit: '1200.50' },
          { accountId: acc('CASH'), credit: '1200.50' },
        ],
        '2026-11-01',
        'Cement',
      );
      await posted(
        [
          { accountId: site.id, debit: '300' },
          { accountId: acc('CASH'), credit: '300' },
        ],
        '2026-11-15',
        'Sand',
      );
      const later = await posted(
        [
          { accountId: site.id, debit: '99.50' },
          { accountId: acc('CASH'), credit: '99.50' },
        ],
        '2026-12-20',
        'Bricks',
      );

      const tb = data<TrialBalanceDto>(await as('acct').get('/reports/trial-balance'));
      expect(tb.totalDebit).toBe(tb.totalCredit);
      expect(tb.rows.find((r) => r.account.id === site.id)).toMatchObject({
        debit: '1600.00',
        credit: '0.00',
      });
      const nov = data<TrialBalanceDto>(
        await as('acct').get('/reports/trial-balance?asOf=2026-11-30'),
      );
      expect(nov.rows.find((r) => r.account.id === site.id)).toMatchObject({ debit: '1500.50' });
      expect(nov.totalDebit).toBe(nov.totalCredit);

      const ledger = data<LedgerDto>(
        await as('acct').get(`/reports/ledger?accountId=${site.id}&from=2026-11-10&to=2026-12-31`),
      );
      expect(ledger.openingBalance).toBe('1200.50');
      expect(ledger.rows.map((r) => [r.narration, r.debit, r.balance])).toEqual([
        ['Sand', '300.00', '1500.50'],
        ['Bricks', '99.50', '1600.00'],
      ]);
      expect(ledger.closingBalance).toBe('1600.00');

      // A reversal cancels out in the balances.
      await as('fm').send('post', `/journals/${later.id}/reverse`, {
        reason: 'Wrong',
        entryDate: '2026-12-21',
        version: later.version,
      });
      const after = data<TrialBalanceDto>(
        await as('acct').get('/reports/trial-balance?asOf=2026-12-31'),
      );
      expect(after.rows.find((r) => r.account.id === site.id)).toMatchObject({ debit: '1500.50' });

      // Owners' equity (credit-normal) ledger is credit-positive.
      const equity = data<LedgerDto>(
        await as('acct').get(`/reports/ledger?accountId=${acc('OWNERS_EQUITY')}`),
      );
      expect(Number(equity.closingBalance)).toBeGreaterThan(0);

      // Deactivating an account with a balance is refused.
      const deact = await as('fm').send('put', `/accounts/${site.id}`, {
        code: site.code,
        name: site.name,
        type: 'EXPENSE',
        parentId: null,
        isDepositAccount: false,
        isActive: false,
        version: site.version,
      });
      expect(fields(deact)).toContain('isActive');
      expect((await as('sales').get('/reports/trial-balance')).status).toBe(403);
    });
  });

  describe('database guards (as the application role)', () => {
    it('posted entries and their lines cannot be changed or deleted; POSTED → REVERSED only', async () => {
      const e = await posted([
        { accountId: acc('CASH'), debit: '11' },
        { accountId: acc('OWNERS_EQUITY'), credit: '11' },
      ]);
      await expect(
        db(
          (tx) =>
            tx.$executeRaw`UPDATE journal_entries SET narration = 'tampered' WHERE id = ${e.id}::uuid`,
        ),
      ).rejects.toThrow();
      await expect(
        db(
          (tx) =>
            tx.$executeRaw`UPDATE journal_entries SET status = 'DRAFT' WHERE id = ${e.id}::uuid`,
        ),
      ).rejects.toThrow();
      await expect(
        db((tx) => tx.$executeRaw`DELETE FROM journal_entries WHERE id = ${e.id}::uuid`),
      ).rejects.toThrow();
      await expect(
        db((tx) => tx.$executeRaw`DELETE FROM journal_entry_lines WHERE entry_id = ${e.id}::uuid`),
      ).rejects.toThrow();
      await expect(
        db(
          (
            tx,
          ) => tx.$executeRaw`INSERT INTO journal_entry_lines (id, organization_id, entry_id, account_id, debit, credit, sort_order)
                                  VALUES (gen_random_uuid(), ${orgId}::uuid, ${e.id}::uuid, ${acc('CASH')}::uuid, 5, 0, 9)`,
        ),
      ).rejects.toThrow();
      // The one allowed change.
      await db(
        (tx) =>
          tx.$executeRaw`UPDATE journal_entries SET status = 'REVERSED' WHERE id = ${e.id}::uuid`,
      );
      await expect(
        db(
          (tx) =>
            tx.$executeRaw`UPDATE journal_entries SET status = 'POSTED' WHERE id = ${e.id}::uuid`,
        ),
      ).rejects.toThrow();
    });

    it('the commit-time check rejects an unbalanced posted entry written directly', async () => {
      const yearId = data<FiscalYearDto[]>(await as('acct').get('/fiscal-years')).find(
        (y) => y.label === 'FY 2026-27',
      )!.id;
      const memberId = await db(
        async (tx) =>
          (
            await tx.organizationMember.findFirstOrThrow({
              where: { userId: users.owner },
              select: { id: true },
            })
          ).id,
      );
      await expect(
        db(async (tx) => {
          const [row] = await tx.$queryRaw<{ id: string }[]>`
            INSERT INTO journal_entries (id, organization_id, entry_date, narration, source_type, created_by_member_id, updated_at)
            VALUES (gen_random_uuid(), ${orgId}::uuid, '2026-12-01', 'Sneaky', 'MANUAL', ${memberId}::uuid, now())
            RETURNING id`;
          await tx.$executeRaw`INSERT INTO journal_entry_lines (id, organization_id, entry_id, account_id, debit, credit, sort_order)
                               VALUES (gen_random_uuid(), ${orgId}::uuid, ${row!.id}::uuid, ${acc('CASH')}::uuid, 100, 0, 1)`;
          await tx.$executeRaw`UPDATE journal_entries
                               SET status = 'POSTED', entry_number = 'JV-HACK', posted_at = now(), fiscal_year_id = ${yearId}::uuid
                               WHERE id = ${row!.id}::uuid`;
        }),
      ).rejects.toThrow();
      const sneaky = await db((tx) => tx.journalEntry.count({ where: { narration: 'Sneaky' } }));
      expect(sneaky).toBe(0);
    });
  });

  describe('tenant isolation', () => {
    it('another organization never sees or touches this ledger', async () => {
      const e = await posted([
        { accountId: acc('CASH'), debit: '1' },
        { accountId: acc('OWNERS_EQUITY'), credit: '1' },
      ]);
      expect((await as('other').get(`/journals/${e.id}`)).status).toBe(404);
      expect(
        (
          await as('other').send('post', `/journals/${e.id}/reverse`, {
            reason: 'hack',
            version: e.version,
          })
        ).status,
      ).toBe(404);
      const bank = chart['BANK']!;
      expect(
        (await as('other').send('put', `/accounts/${bank.id}`, { ...bank, name: 'Hacked name' }))
          .status,
      ).toBe(404);
      expect((await as('other').get(`/reports/ledger?accountId=${bank.id}`)).status).toBe(404);
      const theirs = data<JournalEntryDto[]>(await as('other').get('/journals'));
      expect(theirs.some((j) => j.id === e.id)).toBe(false);
      const theirChart = data<AccountDto[]>(await as('other').get('/accounts'));
      expect(theirChart.some((a) => a.id === bank.id)).toBe(false);
      // Their own journal cannot use our accounts.
      const cross = await as('other').send('post', '/journals', {
        entryDate: '2026-12-01',
        narration: 'Cross',
        lines: [
          { accountId: bank.id, debit: '1' },
          { accountId: theirChart[0]!.id, credit: '1' },
        ],
      });
      expect(code(cross)).toBe('INVALID_STATE');
    });
  });
});
