import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ALL_PERMISSION_KEYS } from '@buildora/shared';
import { withTenant } from '../../../database/tenant.js';
import { ORGANIZATION_HEADER } from '../../../middlewares/resolve-organization.js';
import { uuidv7 } from '../../../shared/ids.js';
import {
  addMember,
  buildDbTestApp,
  createTwoOrganizations,
  createUser,
  disconnectTestClients,
  ownerPrisma,
  testPrisma,
} from '../../../test/db.js';
import { hasTestDatabase, TEST_USER_HEADER, withCsrf } from '../../../test/helpers.js';

/**
 * Tenancy through the HTTP API (docs/SECURITY_TEST_PLAN.md SEC-TEN, AC, PE).
 */
describe.skipIf(!hasTestDatabase)('organizations & tenant context (API)', () => {
  let world: Awaited<ReturnType<typeof createTwoOrganizations>>;
  let app: ReturnType<typeof buildDbTestApp>;

  const as = (userId: string) => ({
    get: (url: string) => request(app).get(url).set(TEST_USER_HEADER, userId),
    post: (url: string) => withCsrf(request(app).post(url)).set(TEST_USER_HEADER, userId),
    patch: (url: string) => withCsrf(request(app).patch(url)).set(TEST_USER_HEADER, userId),
    put: (url: string) => withCsrf(request(app).put(url)).set(TEST_USER_HEADER, userId),
  });

  beforeAll(async () => {
    world = await createTwoOrganizations();
    app = buildDbTestApp();
  });

  afterAll(async () => {
    await disconnectTestClients();
  });

  describe('onboarding', () => {
    it('creates an organization with settings, 13 system roles and the creator as Owner', async () => {
      const founder = await createUser('Founder');
      const slug = `founder-${uuidv7().slice(-8)}`;
      const res = await as(founder.id).post('/api/v1/organizations').send({
        name: '  Founder Homes ',
        slug,
        gstin: '24aaacs1234a1z5',
        organizationId: uuidv7(),
      });
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({
        name: 'Founder Homes',
        slug,
        gstin: '24AAACS1234A1Z5',
        status: 'ACTIVE',
      });
      const orgId = res.body.data.id as string;

      const ctx = await as(founder.id).get(`/api/v1/me/organizations/${orgId}/context`);
      expect(ctx.status).toBe(200);
      expect(ctx.body.data.roles).toEqual(['Organization Owner']);
      expect(ctx.body.data.permissions).toHaveLength(ALL_PERMISSION_KEYS.length);
      expect(ctx.body.data.settings).toMatchObject({
        currency: 'INR',
        timeZone: 'Asia/Kolkata',
        fiscalYearStartMonth: 4,
      });

      const roles = await as(founder.id)
        .get('/api/v1/organization/roles')
        .set(ORGANIZATION_HEADER, orgId);
      expect(roles.status).toBe(200);
      expect(roles.body.data).toHaveLength(13);
      expect(
        roles.body.data.find((r: { systemKey: string }) => r.systemKey === 'ORG_OWNER').memberCount,
      ).toBe(1);

      const user = await testPrisma().user.findUniqueOrThrow({ where: { id: founder.id } });
      expect(user.lastOrganizationId).toBe(orgId);
    });

    it('rejects a taken slug with 409 and a field error, leaving nothing half-created', async () => {
      const user = await createUser();
      const before = await testPrisma().user.findUniqueOrThrow({ where: { id: user.id } });
      const res = await as(user.id)
        .post('/api/v1/organizations')
        .send({ name: 'Copycat', slug: world.orgA.slug });
      expect(res.status).toBe(409);
      expect(res.body.error.details).toEqual([
        { field: 'slug', message: 'Already taken. Try another.' },
      ]);
      const memberships = await as(user.id).get('/api/v1/me/organizations');
      expect(memberships.body.data).toEqual([]);
      const after = await testPrisma().user.findUniqueOrThrow({ where: { id: user.id } });
      expect(after.lastOrganizationId).toBe(before.lastOrganizationId);
    });

    it('validates input with 422 field errors', async () => {
      const user = await createUser();
      const res = await as(user.id)
        .post('/api/v1/organizations')
        .send({ name: 'X', slug: 'admin' });
      expect(res.status).toBe(422);
      const fields = (res.body.error.details as { field: string }[]).map((d) => d.field).sort();
      expect(fields).toEqual(['name', 'slug']);
    });
  });

  describe('authentication and organization selection', () => {
    it('requires authentication', async () => {
      expect((await request(app).get('/api/v1/me/organizations')).status).toBe(401);
      const res = await request(app)
        .get('/api/v1/organization')
        .set(ORGANIZATION_HEADER, world.orgA.id);
      expect(res.status).toBe(401);
    });

    it('TEN-04: requires a well-formed X-Organization-Id on tenant routes', async () => {
      const missing = await as(world.ownerA.id).get('/api/v1/organization');
      expect(missing.status).toBe(400);
      expect(missing.body.error.code).toBe('ORGANIZATION_HEADER_REQUIRED');
      const malformed = await as(world.ownerA.id)
        .get('/api/v1/organization')
        .set(ORGANIZATION_HEADER, "1' OR '1'='1");
      expect(malformed.status).toBe(400);
    });

    it('TEN-03: selecting an organization you do not belong to → 404 + security event', async () => {
      const res = await as(world.ownerA.id)
        .get('/api/v1/organization')
        .set(ORGANIZATION_HEADER, world.orgB.id);
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('ORGANIZATION_NOT_FOUND');

      const events = await ownerPrisma().securityEvent.findMany({
        where: {
          type: 'CROSS_TENANT_ACCESS_ATTEMPT',
          userId: world.ownerA.id,
          organizationId: world.orgB.id,
        },
      });
      expect(events.length).toBeGreaterThanOrEqual(1);
      expect(events[0]?.requestId).toBe(res.body.error.requestId);
    });

    it('a non-existent organization looks exactly like a forbidden one', async () => {
      const ghost = await as(world.ownerA.id)
        .get('/api/v1/organization')
        .set(ORGANIZATION_HEADER, uuidv7());
      const forbidden = await as(world.ownerA.id)
        .get('/api/v1/organization')
        .set(ORGANIZATION_HEADER, world.orgB.id);
      expect(ghost.status).toBe(forbidden.status);
      expect(ghost.body.error.code).toBe(forbidden.body.error.code);
      expect(ghost.body.error.message).toBe(forbidden.body.error.message);
    });

    it('TEN-02: cannot read another organization’s context or modify it', async () => {
      const ctx = await as(world.ownerA.id).get(
        `/api/v1/me/organizations/${world.orgB.id}/context`,
      );
      expect(ctx.status).toBe(404);

      const patch = await as(world.ownerA.id)
        .patch('/api/v1/organization')
        .set(ORGANIZATION_HEADER, world.orgB.id)
        .send({ name: 'Hijacked' });
      expect(patch.status).toBe(404);
      const orgB = await as(world.ownerB.id)
        .get('/api/v1/organization')
        .set(ORGANIZATION_HEADER, world.orgB.id);
      expect(orgB.body.data.organization.name).toBe('Beta Developers');
    });

    it('last-organization only accepts organizations you belong to', async () => {
      const foreign = await as(world.ownerA.id)
        .put('/api/v1/me/last-organization')
        .send({ organizationId: world.orgB.id });
      expect(foreign.status).toBe(404);
      const own = await as(world.ownerA.id)
        .put('/api/v1/me/last-organization')
        .send({ organizationId: world.orgA.id });
      expect(own.status).toBe(204);
    });
  });

  describe('members with different roles in different organizations', () => {
    it('TEN-14: lists only the user’s own workspaces', async () => {
      const res = await as(world.dual.id).get('/api/v1/me/organizations');
      expect(res.status).toBe(200);
      expect(res.body.data.map((o: { id: string }) => o.id).sort()).toEqual(
        [world.orgA.id, world.orgB.id].sort(),
      );
    });

    it('TEN-14: permissions follow the selected organization', async () => {
      const inA = await as(world.dual.id).get(`/api/v1/me/organizations/${world.orgA.id}/context`);
      const inB = await as(world.dual.id).get(`/api/v1/me/organizations/${world.orgB.id}/context`);
      expect(inA.body.data.roles).toEqual(['Sales Executive']);
      expect(inB.body.data.roles).toEqual(['Accountant']);
      expect(inA.body.data.permissions).toContain('crm.lead.view_own');
      expect(inA.body.data.permissions).not.toContain('finance.payment.record');
      expect(inB.body.data.permissions).toContain('finance.payment.record');
      expect(inB.body.data.permissions).not.toContain('crm.lead.view_own');
    });

    it('AC: routes enforce permissions on the backend (403 without them)', async () => {
      const members = await as(world.dual.id)
        .get('/api/v1/organization/members')
        .set(ORGANIZATION_HEADER, world.orgA.id);
      expect(members.status).toBe(403);
      expect(members.body.error.code).toBe('FORBIDDEN');
      const patch = await as(world.dual.id)
        .patch('/api/v1/organization')
        .set(ORGANIZATION_HEADER, world.orgA.id)
        .send({ name: 'Renamed by sales' });
      expect(patch.status).toBe(403);
    });

    it('Owner can update the profile; slug and unknown fields are ignored', async () => {
      const res = await as(world.ownerA.id)
        .patch('/api/v1/organization')
        .set(ORGANIZATION_HEADER, world.orgA.id)
        .send({ name: 'Alpha Builders Pvt Ltd', slug: 'hijack', status: 'CLOSED' });
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        name: 'Alpha Builders Pvt Ltd',
        slug: world.orgA.slug,
        status: 'ACTIVE',
      });
    });

    it('lists members of the current organization only, with cursor pagination', async () => {
      const page1 = await as(world.ownerA.id)
        .get('/api/v1/organization/members?pageSize=1')
        .set(ORGANIZATION_HEADER, world.orgA.id);
      expect(page1.status).toBe(200);
      expect(page1.body.data).toHaveLength(1);
      expect(page1.body.meta).toMatchObject({ pageSize: 1, hasMore: true });

      const page2 = await as(world.ownerA.id)
        .get(`/api/v1/organization/members?pageSize=1&cursor=${page1.body.meta.nextCursor}`)
        .set(ORGANIZATION_HEADER, world.orgA.id);
      expect(page2.body.data).toHaveLength(1);
      const userIds = [page1.body.data[0].userId, page2.body.data[0].userId].sort();
      expect(userIds).toEqual([world.ownerA.id, world.dual.id].sort());
      expect(userIds).not.toContain(world.ownerB.id);

      const tooBig = await as(world.ownerA.id)
        .get('/api/v1/organization/members?pageSize=5000')
        .set(ORGANIZATION_HEADER, world.orgA.id);
      expect(tooBig.status).toBe(422);
    });
  });

  describe('changes take effect on the very next request', () => {
    it('granting and revoking a role changes access immediately (version-keyed cache)', async () => {
      const url = '/api/v1/organization/members';
      const call = () => as(world.dual.id).get(url).set(ORGANIZATION_HEADER, world.orgB.id);
      expect((await call()).status).toBe(403); // Accountant: no org.member.view

      const scope = { organizationId: world.orgB.id, userId: world.ownerB.id };
      const { memberId, adminRoleId } = await withTenant(testPrisma(), scope, async (tx) => ({
        memberId: (
          await tx.organizationMember.findFirstOrThrow({ where: { userId: world.dual.id } })
        ).id,
        adminRoleId: (await tx.role.findFirstOrThrow({ where: { systemKey: 'ADMIN' } })).id,
      }));
      await withTenant(testPrisma(), scope, (tx) =>
        tx.memberRole.create({
          data: { organizationId: world.orgB.id, memberId, roleId: adminRoleId },
        }),
      );
      expect((await call()).status).toBe(200);

      await withTenant(testPrisma(), scope, (tx) =>
        tx.memberRole.deleteMany({ where: { memberId, roleId: adminRoleId } }),
      );
      expect((await call()).status).toBe(403);
    });

    it('a suspended membership loses access on the next request', async () => {
      const temp = await createUser('Temp');
      const memberId = await addMember(world.orgA.id, world.ownerA.id, temp.id, ['READ_ONLY']);
      const call = () => as(temp.id).get(`/api/v1/me/organizations/${world.orgA.id}/context`);
      expect((await call()).status).toBe(200);

      await withTenant(
        testPrisma(),
        { organizationId: world.orgA.id, userId: world.ownerA.id },
        (tx) =>
          tx.organizationMember.update({ where: { id: memberId }, data: { status: 'SUSPENDED' } }),
      );
      expect((await call()).status).toBe(404);
      const list = await as(temp.id).get('/api/v1/me/organizations');
      expect(list.body.data).toEqual([]);
    });

    it('a suspended organization blocks every member with ORGANIZATION_INACTIVE', async () => {
      const owner = await createUser();
      const created = await as(owner.id)
        .post('/api/v1/organizations')
        .send({ name: 'Soon Suspended', slug: `susp-${uuidv7().slice(-8)}` });
      const orgId = created.body.data.id as string;
      await withTenant(testPrisma(), { organizationId: orgId, userId: owner.id }, (tx) =>
        tx.organization.update({ where: { id: orgId }, data: { status: 'SUSPENDED' } }),
      );
      const res = await as(owner.id).get('/api/v1/organization').set(ORGANIZATION_HEADER, orgId);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('ORGANIZATION_INACTIVE');
    });
  });

  it('serves the permission catalogue to signed-in users', async () => {
    const res = await as(world.ownerA.id).get('/api/v1/permissions');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(ALL_PERMISSION_KEYS.length);
  });
});
