/**
 * Phase 2 spike: what does tenant-scoped access (transaction + SET LOCAL + RLS) cost
 * compared to a plain query? Run against the test database (after the test suite has
 * created some organizations):
 *   NODE_ENV=test yarn tsx src/database/tenant-overhead.cli.ts
 * Not part of the test suite (timing-dependent); results are recorded in the docs.
 */
import { loadEnvFile, parseConfig } from '../config/env.js';
import { createOrganizationsService } from '../modules/organizations/organizations.service.js';
import { uuidv7 } from '../shared/ids.js';
import { createPrismaClient } from './prisma.js';
import { withTenant } from './tenant.js';

loadEnvFile();
const prisma = createPrismaClient(parseConfig(process.env));
const ITERATIONS = 300;

function percentile(sorted: number[], p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] ?? 0;
}

async function measure(label: string, fn: () => Promise<unknown>) {
  for (let i = 0; i < 20; i++) await fn(); // warm-up
  const times: number[] = [];
  for (let i = 0; i < ITERATIONS; i++) {
    const start = performance.now();
    await fn();
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  const result = { p50: percentile(times, 50), p95: percentile(times, 95) };
  console.log(
    `${label.padEnd(36)} p50 ${result.p50.toFixed(2)} ms   p95 ${result.p95.toFixed(2)} ms`,
  );
  return result;
}

try {
  // RLS hides every organization without a context, so create a fresh one to measure.
  const user = await prisma.user.create({
    data: { email: `bench-${uuidv7()}@test.buildora.local`, fullName: 'Benchmark' },
    select: { id: true },
  });
  const organization = await createOrganizationsService(prisma).create(user.id, {
    name: 'Benchmark Builders',
    slug: `bench-${uuidv7().slice(-12)}`,
    currency: 'INR',
    timeZone: 'Asia/Kolkata',
    fiscalYearStartMonth: 4,
  });
  const scope = { organizationId: organization.id, userId: user.id };

  const plain = await measure('plain query (no transaction)', () => prisma.permission.findFirst());
  const tx = await measure('transaction, no tenant context', () =>
    prisma.$transaction((t) => t.permission.findFirst()),
  );
  const tenant = await measure('withTenant + RLS-protected query', () =>
    withTenant(prisma, scope, (t) => t.role.findFirst()),
  );
  console.log(
    `\nOverhead vs plain query: p50 +${(tenant.p50 - plain.p50).toFixed(2)} ms, ` +
      `p95 +${(tenant.p95 - plain.p95).toFixed(2)} ms ` +
      `(transaction alone: p95 +${(tx.p95 - plain.p95).toFixed(2)} ms)`,
  );
} finally {
  await prisma.$disconnect();
}
