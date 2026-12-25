import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { parseConfig } from '../../config/env.js';
import { buildTestApp, hasTestDatabase } from '../../test/helpers.js';
import { assertSafeDatabaseRole, createDatabaseProbe } from '../database-probe.js';
import { createPrismaClient, type PrismaClient } from '../prisma.js';

/**
 * Runs against the real test database (backend/.env.test → buildora_test) as the
 * application role, exactly like production.
 */
describe.skipIf(!hasTestDatabase)('database (integration)', () => {
  let prisma: PrismaClient | undefined;

  function probe() {
    prisma ??= createPrismaClient(parseConfig(process.env));
    return createDatabaseProbe(prisma);
  }

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it('connects and answers a ping', async () => {
    await expect(probe().ping()).resolves.toBeUndefined();
  });

  it('connects as buildora_app, which is not a superuser and cannot bypass RLS', async () => {
    const role = await assertSafeDatabaseRole(probe());
    expect(role).toEqual({ roleName: 'buildora_app', isSuperuser: false, bypassesRls: false });
  });

  it('cannot create tables (schema changes are reserved for the owner role)', async () => {
    prisma ??= createPrismaClient(parseConfig(process.env));
    await expect(prisma.$executeRaw`CREATE TABLE should_not_exist (id int)`).rejects.toThrow();
  });

  it('readiness endpoint reports the real database as ok', async () => {
    const res = await request(buildTestApp({ database: probe() })).get('/api/v1/health/ready');
    expect(res.status).toBe(200);
    expect(res.body.data.checks.database).toBe('ok');
  });
});
