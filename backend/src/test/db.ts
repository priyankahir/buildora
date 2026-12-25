import { randomBytes } from 'node:crypto';
import type { SystemRoleKey } from '@buildora/shared';
import { parseConfig } from '../config/env.js';
import { createDatabaseProbe } from '../database/database-probe.js';
import { createPrismaClient, type PrismaClient } from '../database/prisma.js';
import { createOwnerClient } from '../database/seed.js';
import { withTenant } from '../database/tenant.js';
import { createOrganizationsService } from '../modules/organizations/organizations.service.js';
import { uuidv7 } from '../shared/ids.js';
import { buildTestApp } from './helpers.js';

/**
 * Helpers for database-backed tests. They connect as the APPLICATION role
 * (buildora_app) — exactly like production — so Row-Level Security is active.
 * The owner client exists only to inspect rows the app role may not read
 * (e.g. security_events).
 */
let appClient: PrismaClient | undefined;
let ownerClient: PrismaClient | undefined;

export function testPrisma(options: { poolMax?: number } = {}): PrismaClient {
  if (options.poolMax !== undefined) {
    // A dedicated client (e.g. a tiny pool for connection-reuse tests). Caller disconnects.
    return createPrismaClient({ ...parseConfig(process.env), databasePoolMax: options.poolMax });
  }
  appClient ??= createPrismaClient(parseConfig(process.env));
  return appClient;
}

export function ownerPrisma(): PrismaClient {
  const url = process.env['MIGRATION_DATABASE_URL'];
  if (!url) throw new Error('MIGRATION_DATABASE_URL missing in .env.test');
  ownerClient ??= createOwnerClient(url);
  return ownerClient;
}

export async function disconnectTestClients(): Promise<void> {
  await Promise.all([appClient?.$disconnect(), ownerClient?.$disconnect()]);
  appClient = undefined;
  ownerClient = undefined;
}

export function buildDbTestApp() {
  const prisma = testPrisma();
  return buildTestApp({ prisma, database: createDatabaseProbe(prisma) });
}

const suffix = () => randomBytes(4).toString('hex');

export async function createUser(name = 'Test User'): Promise<{ id: string; email: string }> {
  const email = `user-${suffix()}@test.buildora.local`;
  return testPrisma().user.create({
    data: { email, fullName: name, emailVerifiedAt: new Date() },
    select: { id: true, email: true },
  });
}

export async function createOrganization(ownerUserId: string, name = 'Test Builders') {
  return createOrganizationsService(testPrisma()).create(ownerUserId, {
    name,
    slug: `test-${suffix()}`,
    currency: 'INR',
    timeZone: 'Asia/Kolkata',
    fiscalYearStartMonth: 4,
  });
}

/** Add an existing user to an organization with system roles (as the org's owner would). */
export async function addMember(
  organizationId: string,
  actingUserId: string,
  userId: string,
  roleKeys: SystemRoleKey[],
  status: 'ACTIVE' | 'SUSPENDED' = 'ACTIVE',
): Promise<string> {
  return withTenant(testPrisma(), { organizationId, userId: actingUserId }, async (tx) => {
    const roles = await tx.role.findMany({
      where: { organizationId, systemKey: { in: roleKeys } },
      select: { id: true },
    });
    const memberId = uuidv7();
    await tx.organizationMember.create({
      data: { id: memberId, organizationId, userId, status, joinedAt: new Date() },
    });
    await tx.memberRole.createMany({
      data: roles.map((r) => ({ organizationId, memberId, roleId: r.id })),
    });
    return memberId;
  });
}

/** Two organizations, each with its own owner, plus a user who belongs to both. */
export async function createTwoOrganizations() {
  const ownerA = await createUser('Owner A');
  const ownerB = await createUser('Owner B');
  const orgA = await createOrganization(ownerA.id, 'Alpha Builders');
  const orgB = await createOrganization(ownerB.id, 'Beta Developers');
  const dual = await createUser('Dual Member');
  await addMember(orgA.id, ownerA.id, dual.id, ['SALES_EXECUTIVE']);
  await addMember(orgB.id, ownerB.id, dual.id, ['ACCOUNTANT']);
  return { ownerA, ownerB, orgA, orgB, dual };
}
