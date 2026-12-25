/**
 * Reference-data seed (idempotent, safe in every environment).
 * Runs as the OWNER role, because the app role may not write the permission catalogue.
 * Entry point: seed.cli.ts (`prisma db seed`); also used by the test setup.
 *
 * Demo data does NOT belong here (docs/DATABASE_MIGRATION_POLICY.md §2.7).
 */
import { PrismaPg } from '@prisma/adapter-pg';
import { ALL_PERMISSION_KEYS, PERMISSIONS, SUBSCRIPTION_PLANS } from '@buildora/shared';
import { PrismaClient } from '../generated/prisma/client.js';

export function createOwnerClient(connectionString: string): PrismaClient {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString, max: 2 }) });
}

export interface SeedResult {
  upserted: number;
  stale: string[];
}

export async function seedReferenceData(prisma: PrismaClient): Promise<SeedResult> {
  await prisma.$transaction(
    ALL_PERMISSION_KEYS.map((key) => {
      const def = PERMISSIONS[key];
      const data = {
        module: def.module,
        description: def.description,
        isSensitive: 'sensitive' in def,
      };
      return prisma.permission.upsert({ where: { key }, create: { key, ...data }, update: data });
    }),
  );
  // Plans: insert missing ones only. Existing plans are never overwritten, because
  // platform admins may have changed prices or limits in the database.
  await prisma.$transaction(
    SUBSCRIPTION_PLANS.map((plan) =>
      prisma.subscriptionPlan.upsert({
        where: { code: plan.code },
        create: { ...plan },
        update: {},
      }),
    ),
  );

  // Never deleted automatically: roles may still reference them. Remove via a migration.
  const stale = await prisma.permission.findMany({
    where: { key: { notIn: ALL_PERMISSION_KEYS } },
    select: { key: true },
  });
  return { upserted: ALL_PERMISSION_KEYS.length, stale: stale.map((s) => s.key) };
}
