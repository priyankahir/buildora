import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';
import type { AppConfig } from '../config/env.js';

export type { PrismaClient };
/** Prisma namespace (Decimal for money, generated payload types) for modules. */
export { Prisma } from '../generated/prisma/client.js';

/**
 * The single place where a Prisma client is constructed.
 *
 * Other modules never import the generated client (enforced by ESLint). From
 * Phase 2, tenant data is only reachable through `withTenant()` in this folder,
 * which sets the Row-Level Security context per transaction.
 */
export function createPrismaClient(
  config: Pick<AppConfig, 'databaseUrl' | 'databasePoolMax'>,
): PrismaClient {
  const adapter = new PrismaPg({
    connectionString: config.databaseUrl,
    max: config.databasePoolMax,
    application_name: 'buildora-api',
    // Fail fast instead of queueing forever when the pool is exhausted.
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
  });
  return new PrismaClient({ adapter });
}
