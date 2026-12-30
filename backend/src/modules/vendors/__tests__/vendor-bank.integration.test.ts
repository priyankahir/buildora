import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { VendorBankAccountDto, VendorDetailDto, VendorDto } from '@buildora/shared';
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

const ACCOUNT_1 = '501002345678';
const ACCOUNT_2 = '000912345678901';

/**
 * Phase 7.1: vendor bank accounts — four-eyes approval, encryption at rest, masked
 * responses, audited reveal, immutable history.
 */
describe.skipIf(!hasTestDatabase)('vendor bank accounts (API)', () => {
  const app = buildDbTestApp();
  const users = { owner: '', procurement: '', finance: '', reader: '', otherOwner: '' };
  let orgId = '';
  let otherOrgId = '';
  let vendor: VendorDto;

  const as = (userId: string, org = orgId) => ({
    get: (path: string) =>
      request(app)
        .get(`/api/v1/organization${path}`)
        .set(TEST_USER_HEADER, userId)
        .set('X-Organization-Id', org),
    post: (path: string, body: object = {}) =>
      withCsrf(request(app).post(`/api/v1/organization${path}`))
        .set(TEST_USER_HEADER, userId)
        .set('X-Organization-Id', org)
        .send(body),
  });

  const bankInput = (accountNumber: string) => ({
    accountHolderName: 'Shree Cement Traders',
    bankName: 'HDFC Bank',
    branch: 'Pune Camp',
    ifsc: 'hdfc0001234',
    accountNumber,
  });

  const detail = async () =>
    (await as(users.owner).get(`/vendors/${vendor.id}`)).body.data as VendorDetailDto;

  const tenant = <T>(fn: (tx: TenantTx) => Promise<T>) =>
    withTenant(testPrisma(), { organizationId: orgId, userId: users.owner }, fn);

  let first: VendorBankAccountDto;

  beforeAll(async () => {
    const owner = await createUser('Bina Owner');
    const procurement = await createUser('Pavan Procurement');
    const finance = await createUser('Farid Finance');
    const reader = await createUser('Ritu Reader');
    const otherOwner = await createUser('Other Owner');
    orgId = (await createOrganization(owner.id, 'Bank Builders')).id;
    otherOrgId = (await createOrganization(otherOwner.id, 'Other Bank Builders')).id;
    await addMember(orgId, owner.id, procurement.id, ['PROCUREMENT_MANAGER']);
    await addMember(orgId, owner.id, finance.id, ['FINANCE_MANAGER']);
    await addMember(orgId, owner.id, reader.id, ['READ_ONLY']);
    Object.assign(users, {
      owner: owner.id,
      procurement: procurement.id,
      finance: finance.id,
      reader: reader.id,
      otherOwner: otherOwner.id,
    });
    const res = await as(users.procurement).post('/vendors', {
      name: 'Shree Cement Traders',
      isSupplier: true,
    });
    expect(res.status).toBe(201);
    vendor = res.body.data as VendorDto;
  }, 60_000);

  afterAll(async () => {
    await disconnectTestClients();
  });

  it('records a new account as waiting, masked in every response', async () => {
    const res = await as(users.procurement).post(
      `/vendors/${vendor.id}/bank-accounts`,
      bankInput('5010 0234 5678'),
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    first = res.body.data as VendorBankAccountDto;
    expect(first).toMatchObject({
      status: 'PENDING',
      ifsc: 'HDFC0001234',
      accountMasked: 'XXXXXX5678',
      decidedBy: null,
    });
    expect(JSON.stringify(res.body)).not.toContain(ACCOUNT_1);

    const d = await detail();
    expect(d.bankChangePending).toBe(true);
    expect(d.activeBankAccount).toBeNull();
    expect(JSON.stringify(d)).not.toContain(ACCOUNT_1);
  });

  it('stores the full number only encrypted', async () => {
    const row = await tenant((tx) =>
      tx.vendorBankAccount.findFirstOrThrow({
        where: { id: first.id },
        select: { accountEncrypted: true, accountLast4: true },
      }),
    );
    expect(row.accountLast4).toBe('5678');
    expect(row.accountEncrypted.startsWith('v1.')).toBe(true);
    expect(row.accountEncrypted).not.toContain(ACCOUNT_1);
  });

  it('allows one waiting change at a time', async () => {
    const res = await as(users.procurement).post(
      `/vendors/${vendor.id}/bank-accounts`,
      bankInput(ACCOUNT_2),
    );
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('INVALID_STATE');
  });

  it('never echoes an account number in a validation error', async () => {
    for (const accountNumber of ['12AB5678901', ['501002345678'], { n: '501002345678' }]) {
      const res = await as(users.procurement).post(`/vendors/${vendor.id}/bank-accounts`, {
        ...bankInput(ACCOUNT_2),
        accountNumber,
      });
      expect(res.status).toBe(422);
      const body = JSON.stringify(res.body);
      expect(body).not.toContain('501002345678');
      expect(body).not.toContain('12AB5678901');
    }
  });

  it('refuses approval by someone without the permission, or by the requester', async () => {
    // Procurement entered it and cannot approve (no vendor.bank.approve).
    const own = await as(users.procurement).post(
      `/vendors/${vendor.id}/bank-accounts/${first.id}/decision`,
      { decision: 'APPROVE', version: first.version },
    );
    expect(own.status).toBe(403);
    const reader = await as(users.reader).post(
      `/vendors/${vendor.id}/bank-accounts/${first.id}/decision`,
      { decision: 'APPROVE', version: first.version },
    );
    expect(reader.status).toBe(403);
  });

  it('needs a reason to reject', async () => {
    const res = await as(users.finance).post(
      `/vendors/${vendor.id}/bank-accounts/${first.id}/decision`,
      { decision: 'REJECT', version: first.version },
    );
    expect(res.status).toBe(422);
  });

  it('activates the account when someone else approves it', async () => {
    const res = await as(users.finance).post(
      `/vendors/${vendor.id}/bank-accounts/${first.id}/decision`,
      { decision: 'APPROVE', version: first.version },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'ACTIVE', decidedBy: { name: 'Farid Finance' } });

    const d = await detail();
    expect(d.activeBankAccount).toEqual({
      bankName: 'HDFC Bank',
      ifsc: 'HDFC0001234',
      accountMasked: 'XXXXXX5678',
    });
    expect(d.bankChangePending).toBe(false);

    const again = await as(users.finance).post(
      `/vendors/${vendor.id}/bank-accounts/${first.id}/decision`,
      { decision: 'APPROVE', version: first.version + 1 },
    );
    expect(again.status).toBe(422);
  });

  it('refuses entering the active account again', async () => {
    const res = await as(users.procurement).post(
      `/vendors/${vendor.id}/bank-accounts`,
      bankInput(ACCOUNT_1),
    );
    expect(res.status).toBe(422);
    expect(res.body.error.message).toContain('already the active account');
  });

  it('a requester with the approve permission still cannot approve their own change', async () => {
    const res = await as(users.owner).post(
      `/vendors/${vendor.id}/bank-accounts`,
      bankInput(ACCOUNT_2),
    );
    expect(res.status).toBe(201);
    const second = res.body.data as VendorBankAccountDto;
    const own = await as(users.owner).post(
      `/vendors/${vendor.id}/bank-accounts/${second.id}/decision`,
      { decision: 'APPROVE', version: second.version },
    );
    expect(own.status).toBe(403);
    expect(own.body.error.message).toContain('Someone other than');

    // The database refuses it as well, whatever the application does.
    const ownerMember = await tenant((tx) =>
      tx.organizationMember.findFirstOrThrow({
        where: { organizationId: orgId, userId: users.owner },
        select: { id: true },
      }),
    );
    await expect(
      tenant((tx) =>
        tx.vendorBankAccount.update({
          where: { id: second.id },
          data: {
            status: 'REJECTED',
            rejectionReason: 'x',
            decidedByMemberId: ownerMember.id,
            decidedAt: new Date(),
          },
        }),
      ),
    ).rejects.toThrow();
  });

  it('replaces the old active account when a change is approved', async () => {
    const pending = (await detail()).bankAccounts.find((b) => b.status === 'PENDING')!;
    const res = await as(users.finance).post(
      `/vendors/${vendor.id}/bank-accounts/${pending.id}/decision`,
      { decision: 'APPROVE', version: pending.version },
    );
    expect(res.status).toBe(200);
    const d = await detail();
    expect(d.bankAccounts.map((b) => [b.accountMasked, b.status])).toEqual([
      ['XXXXXX8901', 'ACTIVE'],
      ['XXXXXX5678', 'REPLACED'],
    ]);
  });

  it('rejects and withdraws waiting changes', async () => {
    const a = (
      await as(users.procurement).post(
        `/vendors/${vendor.id}/bank-accounts`,
        bankInput('111122223333'),
      )
    ).body.data as VendorBankAccountDto;
    const rejected = await as(users.finance).post(
      `/vendors/${vendor.id}/bank-accounts/${a.id}/decision`,
      { decision: 'REJECT', reason: 'Cancelled cheque does not match', version: a.version },
    );
    expect(rejected.status).toBe(200);
    expect(rejected.body.data).toMatchObject({
      status: 'REJECTED',
      rejectionReason: 'Cancelled cheque does not match',
    });

    const b = (
      await as(users.procurement).post(
        `/vendors/${vendor.id}/bank-accounts`,
        bankInput('444455556666'),
      )
    ).body.data as VendorBankAccountDto;
    expect(
      (
        await as(users.reader).post(`/vendors/${vendor.id}/bank-accounts/${b.id}/cancel`, {
          version: b.version,
        })
      ).status,
    ).toBe(403);
    const withdrawn = await as(users.procurement).post(
      `/vendors/${vendor.id}/bank-accounts/${b.id}/cancel`,
      { version: b.version },
    );
    expect(withdrawn.status).toBe(200);
    expect(withdrawn.body.data.status).toBe('CANCELLED');
    expect((await detail()).activeBankAccount?.accountMasked).toBe('XXXXXX8901');
  });

  it('reveals the full number only to approvers, and audits it', async () => {
    const active = (await detail()).bankAccounts.find((b) => b.status === 'ACTIVE')!;
    const path = `/vendors/${vendor.id}/bank-accounts/${active.id}/reveal`;
    expect((await as(users.procurement).post(path)).status).toBe(403);
    expect((await as(users.reader).post(path)).status).toBe(403);
    const res = await as(users.finance).post(path);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ accountNumber: ACCOUNT_2 });
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('audits every step without ever recording an account number', async () => {
    const audit = await tenant((tx) =>
      tx.auditLog.findMany({
        where: { organizationId: orgId, entityId: vendor.id },
        select: { action: true, before: true, after: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
    );
    expect(audit.map((a) => a.action)).toEqual([
      'vendor.created',
      'vendor.bank_change_requested',
      'vendor.bank_change_approved',
      'vendor.bank_change_requested',
      'vendor.bank_change_approved',
      'vendor.bank_change_requested',
      'vendor.bank_change_rejected',
      'vendor.bank_change_requested',
      'vendor.bank_change_withdrawn',
      'vendor.bank_revealed',
    ]);
    const all = JSON.stringify(audit);
    for (const n of [ACCOUNT_1, ACCOUNT_2, '111122223333', '444455556666']) {
      expect(all).not.toContain(n);
    }
  });

  it('keeps account history immutable at the database', async () => {
    const active = (await detail()).bankAccounts.find((b) => b.status === 'ACTIVE')!;
    await expect(
      tenant((tx) =>
        tx.vendorBankAccount.update({ where: { id: active.id }, data: { ifsc: 'SBIN0000001' } }),
      ),
    ).rejects.toThrow();
    await expect(
      tenant((tx) =>
        tx.vendorBankAccount.update({ where: { id: active.id }, data: { status: 'PENDING' } }),
      ),
    ).rejects.toThrow();
    await expect(
      tenant((tx) => tx.vendorBankAccount.deleteMany({ where: { id: active.id } })),
    ).rejects.toThrow();
  });

  it('keeps other organizations out', async () => {
    const active = (await detail()).bankAccounts.find((b) => b.status === 'ACTIVE')!;
    const other = as(users.otherOwner, otherOrgId);
    expect(
      (await other.post(`/vendors/${vendor.id}/bank-accounts/${active.id}/reveal`)).status,
    ).toBe(404);
    expect(
      (await other.post(`/vendors/${vendor.id}/bank-accounts`, bankInput('777788889999'))).status,
    ).toBe(404);
  });
});
