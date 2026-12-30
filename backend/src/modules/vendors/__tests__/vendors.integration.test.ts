import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { VendorDetailDto, VendorDto } from '@buildora/shared';
import { withTenant } from '../../../database/tenant.js';
import { uuidv7 } from '../../../shared/ids.js';
import {
  addMember,
  buildDbTestApp,
  createOrganization,
  createUser,
  disconnectTestClients,
  testPrisma,
} from '../../../test/db.js';
import { hasTestDatabase, TEST_USER_HEADER, withCsrf } from '../../../test/helpers.js';

/** Phase 7.1: vendors & contractors — kinds, visibility, GSTIN, editing, archiving, isolation. */
describe.skipIf(!hasTestDatabase)('vendors (API)', () => {
  const app = buildDbTestApp();
  const users = {
    owner: '',
    procurement: '',
    finance: '',
    inventory: '',
    reader: '',
    sales: '',
    otherOwner: '',
  };
  let orgId = '';
  let otherOrgId = '';

  const as = (userId: string, org = orgId) => ({
    get: (path: string) =>
      request(app)
        .get(`/api/v1/organization${path}`)
        .set(TEST_USER_HEADER, userId)
        .set('X-Organization-Id', org),
    send: (method: 'post' | 'put', path: string, body: object = {}) =>
      withCsrf(request(app)[method](`/api/v1/organization${path}`))
        .set(TEST_USER_HEADER, userId)
        .set('X-Organization-Id', org)
        .send(body),
  });

  async function createVendor(
    input: Record<string, unknown>,
    userId = users.procurement,
    org = orgId,
  ): Promise<VendorDto> {
    const res = await as(userId, org).send('post', '/vendors', input);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body.data as VendorDto;
  }

  const editable = (v: VendorDto) => ({
    name: v.name,
    legalName: v.legalName,
    isSupplier: v.isSupplier,
    isContractor: v.isContractor,
    category: v.category,
    gstin: v.gstin,
    pan: v.pan,
    contactName: v.contactName,
    phone: v.phone,
    email: v.email,
    addressLine: v.addressLine,
    city: v.city,
    state: v.state,
    pincode: v.pincode,
    paymentTermsDays: v.paymentTermsDays,
    notes: v.notes,
  });

  const listIds = async (query: string, userId = users.owner, org = orgId) => {
    const res = await as(userId, org).get(`/vendors?pageSize=100&${query}`);
    expect(res.status).toBe(200);
    return (res.body.data as VendorDto[]).map((v) => v.id);
  };

  const auditFor = (entityId: string) =>
    withTenant(testPrisma(), { organizationId: orgId, userId: users.owner }, (tx) =>
      tx.auditLog.findMany({
        where: { organizationId: orgId, entityId },
        select: { action: true, before: true, after: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
    );

  let cement: VendorDto;
  let mason: VendorDto;

  beforeAll(async () => {
    const owner = await createUser('Olivia Owner');
    const procurement = await createUser('Prakash Procurement');
    const finance = await createUser('Fatima Finance');
    const inventory = await createUser('Ivan Inventory');
    const reader = await createUser('Riya Reader');
    const sales = await createUser('Sunil Sales');
    const otherOwner = await createUser('Other Owner');
    orgId = (await createOrganization(owner.id, 'Vendor Builders')).id;
    otherOrgId = (await createOrganization(otherOwner.id, 'Other Vendors')).id;
    await addMember(orgId, owner.id, procurement.id, ['PROCUREMENT_MANAGER']);
    await addMember(orgId, owner.id, finance.id, ['FINANCE_MANAGER']);
    await addMember(orgId, owner.id, inventory.id, ['INVENTORY_MANAGER']);
    await addMember(orgId, owner.id, reader.id, ['READ_ONLY']);
    await addMember(orgId, owner.id, sales.id, ['SALES_EXECUTIVE']);
    Object.assign(users, {
      owner: owner.id,
      procurement: procurement.id,
      finance: finance.id,
      inventory: inventory.id,
      reader: reader.id,
      sales: sales.id,
      otherOwner: otherOwner.id,
    });

    cement = await createVendor({
      name: 'Shree Cement Traders',
      isSupplier: true,
      category: 'Cement & steel',
      gstin: '27abcde1234f1z5',
      contactName: 'Mahesh Patil',
      phone: '98200 11223',
      email: 'sales@shreecement.example',
      city: 'Pune',
      paymentTermsDays: 30,
    });
    mason = await createVendor({
      name: 'Kale Masonry Works',
      isContractor: true,
      category: 'Masonry',
      phone: '98220 44556',
    });
  }, 60_000);

  afterAll(async () => {
    await disconnectTestClients();
  });

  it('creates vendors with gapless codes and upper-case tax numbers', () => {
    expect(cement.vendorCode).toBe('VEN-00001');
    expect(mason.vendorCode).toBe('VEN-00002');
    expect(cement.gstin).toBe('27ABCDE1234F1Z5');
    expect(cement).toMatchObject({ isSupplier: true, isContractor: false, paymentTermsDays: 30 });
    expect(cement.activeBankAccount).toBeNull();
    expect(cement.bankChangePending).toBe(false);
  });

  it('audits creation without contact details', async () => {
    const audit = await auditFor(cement.id);
    expect(audit.map((a) => a.action)).toEqual(['vendor.created']);
    const after = JSON.stringify(audit[0]?.after);
    expect(after).toContain('Shree Cement Traders');
    expect(after).not.toContain('98200');
    expect(after).not.toContain('sales@shreecement.example');
  });

  it('refuses a vendor that is neither supplier nor contractor, and bad identifiers', async () => {
    const none = await as(users.procurement).send('post', '/vendors', { name: 'Nobody' });
    expect(none.status).toBe(422);
    expect(JSON.stringify(none.body)).toContain('isContractor');
    const bad = await as(users.procurement).send('post', '/vendors', {
      name: 'Bad Ids',
      isSupplier: true,
      gstin: '12345',
      pan: 'ABC',
      paymentTermsDays: 400,
    });
    expect(bad.status).toBe(422);
    const fields = (bad.body.error.details as { field: string }[]).map((d) => d.field).sort();
    expect(fields).toEqual(['gstin', 'pan', 'paymentTermsDays']);
  });

  it('allows one active vendor per GSTIN', async () => {
    const res = await as(users.procurement).send('post', '/vendors', {
      name: 'Shree Cement (duplicate)',
      isSupplier: true,
      gstin: '27ABCDE1234F1Z5',
    });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFLICT');
    expect(res.body.error.details[0].message).toContain('VEN-00001');
  });

  it('shows each member only the kinds they may see', async () => {
    // Inventory Manager: vendor.view only → suppliers.
    expect(await listIds('', users.inventory)).toEqual([cement.id]);
    expect((await as(users.inventory).get(`/vendors/${mason.id}`)).status).toBe(404);
    expect((await as(users.inventory).get(`/vendors/${cement.id}`)).status).toBe(200);
    // Read Only sees both kinds, Sales sees none.
    expect(await listIds('', users.reader)).toEqual([mason.id, cement.id]);
    expect((await as(users.sales).get('/vendors')).status).toBe(403);
    expect((await as(users.sales).get(`/vendors/${cement.id}`)).status).toBe(403);
    expect((await as(users.owner).get(`/vendors/${uuidv7()}`)).status).toBe(404);
  });

  it('filters by kind and searches name, code, GSTIN and category', async () => {
    expect(await listIds('kind=CONTRACTOR')).toEqual([mason.id]);
    expect(await listIds('kind=SUPPLIER')).toEqual([cement.id]);
    expect(await listIds('q=masonry')).toEqual([mason.id]);
    expect(await listIds('q=VEN-00001')).toEqual([cement.id]);
    expect(await listIds('q=27abcde')).toEqual([cement.id]);
    expect((await as(users.owner).get('/vendors?kind=OTHER')).status).toBe(422);
  });

  it('edits with an optimistic lock and audits only what changed', async () => {
    const res = await as(users.procurement).send('put', `/vendors/${cement.id}`, {
      ...editable(cement),
      phone: '98200 99999',
      paymentTermsDays: 45,
      version: cement.version,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const updated = res.body.data as VendorDto;
    expect(updated.paymentTermsDays).toBe(45);
    expect(updated.version).toBe(cement.version + 1);

    const stale = await as(users.procurement).send('put', `/vendors/${cement.id}`, {
      ...editable(cement),
      version: cement.version,
    });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('VERSION_CONFLICT');

    const audit = await auditFor(cement.id);
    const change = audit.find((a) => a.action === 'vendor.updated');
    expect(change?.before).toEqual({ paymentTermsDays: 30, phone: '(previous value)' });
    expect(change?.after).toEqual({ paymentTermsDays: 45, phone: '(new value)' });
    cement = updated;
  });

  it('lets only members who manage every kind change a vendor', async () => {
    // Read Only and Inventory Manager can view but not manage.
    for (const userId of [users.reader, users.inventory]) {
      const res = await as(userId).send('put', `/vendors/${cement.id}`, {
        ...editable(cement),
        version: cement.version,
      });
      expect(res.status).toBe(403);
    }
    // Finance Manager can view (and approve bank details) but not edit vendors.
    expect(
      (await as(users.finance).send('post', '/vendors', { name: 'X Co', isSupplier: true })).status,
    ).toBe(403);
  });

  it('keeps other organizations out', async () => {
    expect((await as(users.otherOwner, otherOrgId).get(`/vendors/${cement.id}`)).status).toBe(404);
    expect(await listIds('', users.otherOwner, otherOrgId)).toEqual([]);
    const res = await as(users.otherOwner, otherOrgId).send('put', `/vendors/${cement.id}`, {
      ...editable(cement),
      version: cement.version,
    });
    expect(res.status).toBe(404);
    // Codes and GSTINs are per organization.
    const theirs = await createVendor(
      { name: 'Their Cement', isSupplier: true, gstin: '27ABCDE1234F1Z5' },
      users.otherOwner,
      otherOrgId,
    );
    expect(theirs.vendorCode).toBe('VEN-00001');
  });

  it('archives: read-only, hidden from lists, GSTIN free again, waiting bank change withdrawn', async () => {
    const temp = await createVendor({
      name: 'Short-lived Steel',
      isSupplier: true,
      gstin: '29AAAPL1234C1Z1',
    });
    const bank = await as(users.procurement).send('post', `/vendors/${temp.id}/bank-accounts`, {
      accountHolderName: 'Short-lived Steel',
      bankName: 'Canara Bank',
      ifsc: 'CNRB0001234',
      accountNumber: '120011223344',
    });
    expect(bank.status).toBe(201);

    expect((await as(users.reader).send('post', `/vendors/${temp.id}/archive`)).status).toBe(403);
    expect((await as(users.procurement).send('post', `/vendors/${temp.id}/archive`)).status).toBe(
      204,
    );
    expect(await listIds('')).not.toContain(temp.id);
    expect(await listIds('includeArchived=true')).toContain(temp.id);

    const detail = (await as(users.owner).get(`/vendors/${temp.id}`)).body.data as VendorDetailDto;
    expect(detail.archivedAt).not.toBeNull();
    expect(detail.bankAccounts.map((b) => b.status)).toEqual(['CANCELLED']);

    const edit = await as(users.procurement).send('put', `/vendors/${temp.id}`, {
      ...editable(temp),
      version: detail.version,
    });
    expect(edit.status).toBe(422);
    expect(edit.body.error.code).toBe('INVALID_STATE');

    const again = await createVendor({
      name: 'Steel (new record)',
      isSupplier: true,
      gstin: '29AAAPL1234C1Z1',
    });
    expect(again.gstin).toBe('29AAAPL1234C1Z1');
  });

  it('cannot delete vendors (no DELETE privilege for the app role)', async () => {
    await expect(
      withTenant(testPrisma(), { organizationId: orgId, userId: users.owner }, (tx) =>
        tx.vendor.deleteMany({ where: { id: mason.id } }),
      ),
    ).rejects.toThrow();
  });

  it('returns bank accounts only masked in the vendor list', async () => {
    const res = await as(users.owner).get('/vendors?pageSize=100');
    const body = JSON.stringify(res.body);
    expect(body).not.toContain('accountEncrypted');
    expect(res.headers['cache-control']).toBe('no-store');
  });
});
