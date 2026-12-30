import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  DashboardSummaryDto,
  MyOrganizationDto,
  OrganizationContextDto,
  StockDocumentDto,
  VendorDto,
  WarehouseDto,
} from '@buildora/shared';
import { withTenant } from '../../../database/tenant.js';
import {
  addMember,
  buildDbTestApp,
  createOrganization,
  createUser,
  disconnectTestClients,
  testPrisma,
} from '../../../test/db.js';
import { hasTestDatabase, TEST_USER_HEADER, withCsrf } from '../../../test/helpers.js';
import { data, errorCode } from '../../crm/__tests__/crm-world.js';

describe.skipIf(!hasTestDatabase)('Try with sample data (Phase 6.6)', () => {
  const app = buildDbTestApp();
  let userId: string;
  let realOrgId: string;
  let sample: MyOrganizationDto;

  const createSample = (user = userId) =>
    withCsrf(request(app).post('/api/v1/organizations/sample')).set(TEST_USER_HEADER, user);
  const tenantGet = (path: string, org: string, user = userId) =>
    request(app)
      .get(`/api/v1/organization${path}`)
      .set(TEST_USER_HEADER, user)
      .set('X-Organization-Id', org);
  const closeSample = (org: string, user = userId) =>
    withCsrf(request(app).post('/api/v1/organization/sample/close'))
      .set(TEST_USER_HEADER, user)
      .set('X-Organization-Id', org);
  const myOrganizations = async () =>
    data<MyOrganizationDto[]>(
      await request(app).get('/api/v1/me/organizations').set(TEST_USER_HEADER, userId),
    );

  beforeAll(async () => {
    userId = (await createUser('Sample Explorer')).id;
    realOrgId = (await createOrganization(userId, 'Real Builders')).id;
    const res = await createSample();
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    sample = data<MyOrganizationDto>(res);
  }, 240_000);

  afterAll(async () => {
    await disconnectTestClients();
  });

  it('creates a separate organization marked as a sample, owned by the user', async () => {
    expect(sample).toMatchObject({ isSample: true, status: 'ACTIVE' });
    expect(sample.id).not.toBe(realOrgId);
    expect(sample.slug).toMatch(/^sample-[0-9a-f]{10}$/);
    const ctx = data<OrganizationContextDto>(
      await request(app)
        .get(`/api/v1/me/organizations/${sample.id}/context`)
        .set(TEST_USER_HEADER, userId),
    );
    expect(ctx.organization.isSample).toBe(true);
    expect(ctx.roles).toContain('Organization Owner');
    const listed = await myOrganizations();
    expect(listed.find((o) => o.id === realOrgId)?.isSample).toBe(false);
    expect(listed.find((o) => o.id === sample.id)?.isSample).toBe(true);
  });

  it('asking again returns the same sample instead of a second one', async () => {
    const again = await createSample();
    expect(again.status).toBe(200);
    expect(data<MyOrganizationDto>(again).id).toBe(sample.id);
  });

  it('fills the sample with a project whose figures show on the dashboard', async () => {
    const s = data<DashboardSummaryDto>(await tenantGet('/dashboard', sample.id));
    expect(s.projects).toEqual({ active: 1 });
    expect(s.units).toMatchObject({ total: 64, onHold: 2, booked: 10 });
    const months = s.sales?.monthly ?? [];
    expect(months.reduce((n, m) => n + m.bookings, 0)).toBe(10);
    expect(months.filter((m) => m.bookings > 0).length).toBeGreaterThanOrEqual(5);
    expect(s.sales?.holdsExpiringSoon).toHaveLength(2);
    expect(
      (s.collections?.monthly ?? []).filter((m) => m.amount !== '0.00').length,
    ).toBeGreaterThanOrEqual(5);
    expect(s.receivables?.overdueCount).toBeGreaterThanOrEqual(1);
    expect(s.crm?.openLeads).toBe(10);
    expect(s.crm?.myFollowUps.some((f) => f.overdue)).toBe(true);
  });

  it('includes suppliers and contractors, one with a bank account waiting for approval', async () => {
    const vendors = data<VendorDto[]>(await tenantGet('/vendors?pageSize=100', sample.id));
    expect(vendors).toHaveLength(5);
    expect(vendors.filter((v) => v.isSupplier)).toHaveLength(3);
    expect(vendors.filter((v) => v.isContractor)).toHaveLength(3);
    expect(vendors.filter((v) => v.bankChangePending)).toHaveLength(1);
    expect(data<VendorDto[]>(await tenantGet('/vendors', realOrgId))).toEqual([]);
  });

  it('includes stores, materials and opening stock waiting for approval', async () => {
    const stores = data<WarehouseDto[]>(await tenantGet('/stock/warehouses', sample.id));
    expect(stores.map((w) => w.code)).toEqual(['CENTRAL', 'GM-SITE']);
    const docs = data<StockDocumentDto[]>(await tenantGet('/stock/documents', sample.id));
    expect(docs).toHaveLength(1);
    expect(docs[0]).toMatchObject({ type: 'ADJUSTMENT', status: 'PENDING_APPROVAL', lineCount: 6 });
    expect(data<StockDocumentDto[]>(await tenantGet('/stock/documents', realOrgId))).toEqual([]);
  });

  it('keeps the books balanced and touches no other organization', async () => {
    const sums = await withTenant(testPrisma(), { organizationId: sample.id, userId }, (tx) =>
      tx.journalEntryLine.aggregate({ _sum: { debit: true, credit: true } }),
    );
    expect(sums._sum.debit?.toFixed(2)).toBe(sums._sum.credit?.toFixed(2));
    const real = data<DashboardSummaryDto>(await tenantGet('/dashboard', realOrgId));
    expect(real.units?.total).toBe(0);
    expect(real.sales?.bookingsThisMonth).toBe(0);
  });

  it('refuses to close a real organization', async () => {
    const res = await closeSample(realOrgId);
    expect(res.status).toBe(422);
    expect(errorCode(res)).toBe('INVALID_STATE');
  });

  it('only members who manage settings may close a sample', async () => {
    const reader = await createUser('Sample Reader');
    await addMember(sample.id, userId, reader.id, ['READ_ONLY']);
    expect((await closeSample(sample.id, reader.id)).status).toBe(403);
  });

  it('closing hides the sample and blocks access; a new one can then be created', async () => {
    expect((await closeSample(sample.id)).status).toBe(204);
    expect((await myOrganizations()).some((o) => o.id === sample.id)).toBe(false);
    const blocked = await tenantGet('/dashboard', sample.id);
    expect(blocked.status).toBe(403);
    expect(errorCode(blocked)).toBe('ORGANIZATION_INACTIVE');
    // Nothing was deleted: the organization row is still there, closed.
    const row = await withTenant(testPrisma(), { organizationId: sample.id, userId }, (tx) =>
      tx.organization.findUnique({ where: { id: sample.id }, select: { status: true } }),
    );
    expect(row?.status).toBe('CLOSED');

    const fresh = await createSample();
    expect(fresh.status).toBe(201);
    expect(data<MyOrganizationDto>(fresh).id).not.toBe(sample.id);
  }, 240_000);
});
