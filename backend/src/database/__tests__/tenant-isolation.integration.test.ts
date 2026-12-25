import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { uuidv7 } from '../../shared/ids.js';
import {
  createTwoOrganizations,
  disconnectTestClients,
  ownerPrisma,
  testPrisma,
} from '../../test/db.js';
import { hasTestDatabase } from '../../test/helpers.js';
import { withTenant, withUserContext } from '../tenant.js';

/**
 * Database-level tenant isolation (docs/TENANT_ISOLATION.md §7, docs/SECURITY_TEST_PLAN.md
 * SEC-TEN). These tests deliberately write "buggy" queries — no organization filter,
 * wrong organization ids — and prove that PostgreSQL itself refuses them.
 */
describe.skipIf(!hasTestDatabase)('tenant isolation (database layer)', () => {
  let world: Awaited<ReturnType<typeof createTwoOrganizations>>;
  const scopeA = () => ({ organizationId: world.orgA.id, userId: world.ownerA.id });
  const scopeB = () => ({ organizationId: world.orgB.id, userId: world.ownerB.id });

  beforeAll(async () => {
    world = await createTwoOrganizations();
  });

  afterAll(async () => {
    await disconnectTestClients();
  });

  it('TEN-01: a query WITHOUT any organization filter only returns the current org', async () => {
    const roles = await withTenant(testPrisma(), scopeA(), (tx) => tx.role.findMany());
    expect(roles).toHaveLength(13);
    expect(new Set(roles.map((r) => r.organizationId))).toEqual(new Set([world.orgA.id]));

    const members = await withTenant(testPrisma(), scopeA(), (tx) =>
      tx.organizationMember.findMany(),
    );
    expect(new Set(members.map((m) => m.organizationId))).toEqual(new Set([world.orgA.id]));
  });

  it('TEN-01: explicitly asking for another org returns nothing', async () => {
    const roles = await withTenant(testPrisma(), scopeA(), (tx) =>
      tx.role.findMany({ where: { organizationId: world.orgB.id } }),
    );
    expect(roles).toHaveLength(0);
    const org = await withTenant(testPrisma(), scopeA(), (tx) =>
      tx.organization.findUnique({ where: { id: world.orgB.id } }),
    );
    expect(org).toBeNull();
  });

  it('TEN-06: no tenant context at all → zero rows, and writes are rejected', async () => {
    const prisma = testPrisma();
    expect(await prisma.role.findMany()).toHaveLength(0);
    expect(await prisma.organization.findMany()).toHaveLength(0);
    expect(await prisma.organizationSettings.findMany()).toHaveLength(0);
    await expect(
      prisma.role.create({
        data: { organizationId: world.orgA.id, name: `No context ${uuidv7()}` },
      }),
    ).rejects.toThrow();
  });

  it('TEN-07: a random (non-existent) organization context sees nothing', async () => {
    const random = { organizationId: uuidv7(), userId: uuidv7() };
    const [roles, orgs, members] = await withTenant(testPrisma(), random, (tx) =>
      Promise.all([
        tx.role.findMany(),
        tx.organization.findMany(),
        tx.organizationMember.findMany(),
      ]),
    );
    expect(roles).toHaveLength(0);
    expect(orgs).toHaveLength(0);
    expect(members).toHaveLength(0);
  });

  it('TEN-08: inserting a row for another organization is rejected (WITH CHECK)', async () => {
    await expect(
      withTenant(testPrisma(), scopeA(), (tx) =>
        tx.role.create({ data: { organizationId: world.orgB.id, name: `Smuggled ${uuidv7()}` } }),
      ),
    ).rejects.toThrow();
  });

  it('TEN-08: updating or deleting another organization’s rows affects nothing', async () => {
    const result = await withTenant(testPrisma(), scopeA(), async (tx) => ({
      updated: await tx.role.updateMany({
        where: { organizationId: world.orgB.id },
        data: { description: 'hacked' },
      }),
      orgUpdated: await tx.organization.updateMany({
        where: { id: world.orgB.id },
        data: { name: 'hacked' },
      }),
      deleted: await tx.rolePermission.deleteMany({ where: { organizationId: world.orgB.id } }),
    }));
    expect(result.updated.count).toBe(0);
    expect(result.orgUpdated.count).toBe(0);
    expect(result.deleted.count).toBe(0);
    const orgB = await withTenant(testPrisma(), scopeB(), (tx) =>
      tx.organization.findUniqueOrThrow({ where: { id: world.orgB.id } }),
    );
    expect(orgB.name).toBe('Beta Developers');
  });

  it('TEN-05: a composite foreign key refuses to link Org A’s member to Org B’s role', async () => {
    const roleB = await withTenant(testPrisma(), scopeB(), (tx) =>
      tx.role.findFirstOrThrow({ where: { systemKey: 'ADMIN' }, select: { id: true } }),
    );
    const memberA = await withTenant(testPrisma(), scopeA(), (tx) =>
      tx.organizationMember.findFirstOrThrow({
        where: { userId: world.ownerA.id },
        select: { id: true },
      }),
    );
    await expect(
      withTenant(testPrisma(), scopeA(), (tx) =>
        tx.memberRole.create({
          data: { organizationId: world.orgA.id, memberId: memberA.id, roleId: roleB.id },
        }),
      ),
    ).rejects.toMatchObject({ code: 'P2003' });
  });

  it('TEN-09: tenant context never survives the transaction on a reused connection', async () => {
    const prisma = testPrisma({ poolMax: 1 }); // force connection reuse
    try {
      await expect(
        withTenant(prisma, scopeA(), async (tx) => {
          await tx.role.findMany();
          throw new Error('boom'); // roll back
        }),
      ).rejects.toThrow('boom');
      const afterRollback = await prisma.$queryRaw<{ org: string | null }[]>`
        SELECT NULLIF(current_setting('app.org_id', true), '') AS org`;
      expect(afterRollback[0]?.org ?? null).toBeNull();

      await withTenant(prisma, scopeA(), (tx) => tx.role.findMany());
      const afterCommit = await prisma.$queryRaw<{ org: string | null }[]>`
        SELECT NULLIF(current_setting('app.org_id', true), '') AS org`;
      expect(afterCommit[0]?.org ?? null).toBeNull();
      expect(await prisma.role.findMany()).toHaveLength(0);
    } finally {
      await prisma.$disconnect();
    }
  });

  it('TEN-10: concurrent requests for different orgs on a small pool never mix data', async () => {
    const prisma = testPrisma({ poolMax: 3 });
    try {
      const results = await Promise.all(
        Array.from({ length: 60 }, (_, i) => {
          const scope = i % 2 === 0 ? scopeA() : scopeB();
          return withTenant(prisma, scope, async (tx) => {
            await tx.$executeRaw`SELECT pg_sleep(0.002)`; // encourage interleaving
            const roles = await tx.role.findMany({ select: { organizationId: true } });
            return {
              expected: scope.organizationId,
              seen: new Set(roles.map((r) => r.organizationId)),
            };
          });
        }),
      );
      for (const { expected, seen } of results) expect(seen).toEqual(new Set([expected]));
    } finally {
      await prisma.$disconnect();
    }
  });

  it('a user without org context sees only their OWN memberships across organizations', async () => {
    const memberships = await withUserContext(testPrisma(), world.dual.id, (tx) =>
      tx.organizationMember.findMany({ select: { organizationId: true, userId: true } }),
    );
    expect(memberships.map((m) => m.organizationId).sort()).toEqual(
      [world.orgA.id, world.orgB.id].sort(),
    );
    expect(new Set(memberships.map((m) => m.userId))).toEqual(new Set([world.dual.id]));
    // …but cannot read the roles inside those organizations without org context.
    const roles = await withUserContext(testPrisma(), world.dual.id, (tx) => tx.role.findMany());
    expect(roles).toHaveLength(0);
  });

  it('authz_version is bumped by triggers on role grants, role permissions and status', async () => {
    const memberId = await withTenant(
      testPrisma(),
      scopeB(),
      async (tx) =>
        (await tx.organizationMember.findFirstOrThrow({ where: { userId: world.dual.id } })).id,
    );
    const version = () =>
      withTenant(
        testPrisma(),
        scopeB(),
        async (tx) =>
          (await tx.organizationMember.findUniqueOrThrow({ where: { id: memberId } })).authzVersion,
      );

    const v0 = await version();
    const readOnly = await withTenant(testPrisma(), scopeB(), (tx) =>
      tx.role.findFirstOrThrow({ where: { systemKey: 'READ_ONLY' } }),
    );
    await withTenant(testPrisma(), scopeB(), (tx) =>
      tx.memberRole.create({
        data: { organizationId: world.orgB.id, memberId, roleId: readOnly.id },
      }),
    );
    const v1 = await version();
    expect(v1).toBeGreaterThan(v0);

    await withTenant(testPrisma(), scopeB(), (tx) =>
      tx.rolePermission.create({
        data: {
          organizationId: world.orgB.id,
          roleId: readOnly.id,
          permissionKey: 'org.member.view',
        },
      }),
    );
    const v2 = await version();
    expect(v2).toBeGreaterThan(v1);

    await withTenant(testPrisma(), scopeB(), (tx) =>
      tx.organizationMember.update({ where: { id: memberId }, data: { status: 'SUSPENDED' } }),
    );
    const v3 = await version();
    expect(v3).toBeGreaterThan(v2);

    // restore for other tests
    await withTenant(testPrisma(), scopeB(), async (tx) => {
      await tx.organizationMember.update({ where: { id: memberId }, data: { status: 'ACTIVE' } });
      await tx.memberRole.deleteMany({ where: { memberId, roleId: readOnly.id } });
      await tx.rolePermission.delete({
        where: { roleId_permissionKey: { roleId: readOnly.id, permissionKey: 'org.member.view' } },
      });
    });
  });
});

describe.skipIf(!hasTestDatabase)('database privileges and catalogue (CI guard rails)', () => {
  afterAll(async () => {
    await disconnectTestClients();
  });

  it('TEN-15: every table with organization_id has RLS enabled, forced and a policy', async () => {
    // security_events is the single, deliberate exception: the app role may INSERT
    // but never SELECT it, so there is nothing for RLS to filter.
    const allowedWithoutRls = new Set(['security_events']);
    const tables = await ownerPrisma().$queryRaw<
      { table: string; rls: boolean; forced: boolean; policies: bigint }[]
    >`
      SELECT c.relname AS table, c.relrowsecurity AS rls, c.relforcerowsecurity AS forced,
             (SELECT count(*) FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname) AS policies
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r'
        AND EXISTS (SELECT 1 FROM information_schema.columns col
                    WHERE col.table_schema = 'public' AND col.table_name = c.relname
                      AND col.column_name = 'organization_id')`;

    expect(tables.length).toBeGreaterThanOrEqual(5);
    const unprotected = tables
      .filter((t) => !allowedWithoutRls.has(t.table))
      .filter((t) => !t.rls || !t.forced || t.policies === 0n)
      .map((t) => t.table);
    expect(unprotected).toEqual([]);

    const orgs = await ownerPrisma().$queryRaw<{ rls: boolean; forced: boolean }[]>`
      SELECT relrowsecurity AS rls, relforcerowsecurity AS forced FROM pg_class WHERE relname = 'organizations'`;
    expect(orgs[0]).toEqual({ rls: true, forced: true });
  });

  it('the app role cannot read security events, edit the permission catalogue, or delete core records', async () => {
    const prisma = testPrisma();
    await expect(prisma.securityEvent.findMany()).rejects.toThrow();
    await expect(
      prisma.permission.create({ data: { key: 'evil.grant', module: 'x', description: 'x' } }),
    ).rejects.toThrow();
    await expect(prisma.$executeRaw`DELETE FROM organizations WHERE false`).rejects.toThrow();
    await expect(prisma.$executeRaw`DELETE FROM users WHERE false`).rejects.toThrow();
    await expect(prisma.$executeRaw`TRUNCATE roles`).rejects.toThrow();
  });
});
