import type { Request } from 'express';
import { pino } from 'pino';
import { createApp } from '../app.js';
import type { DatabaseProbe, DatabaseRoleInfo } from '../database/database-probe.js';
import type { PrismaClient } from '../database/prisma.js';
import type { Authenticator } from '../middlewares/authenticate.js';
import { isUuid } from '../shared/ids.js';

export const silentLogger = pino({ level: 'silent' });

export const SAFE_ROLE: DatabaseRoleInfo = {
  roleName: 'buildora_app',
  isSuperuser: false,
  bypassesRls: false,
};

export function fakeDatabase(overrides: Partial<DatabaseProbe> = {}): DatabaseProbe {
  return {
    ping: () => Promise.resolve(),
    getRoleInfo: () => Promise.resolve(SAFE_ROLE),
    ...overrides,
  };
}

export const TEST_USER_HEADER = 'x-test-user-id';

/**
 * TEST-ONLY authenticator: trusts a user id in a header. It exists only under
 * src/test and is never wired into the real server (which uses Phase 4 sessions).
 */
export const headerAuthenticator: Authenticator = (req: Request) => {
  const userId = req.get(TEST_USER_HEADER);
  return Promise.resolve(isUuid(userId) ? { userId, sessionId: null } : null);
};

/** A Prisma stand-in for tests that never reach the database. */
const unusedPrisma = new Proxy({} as PrismaClient, {
  get() {
    throw new Error('This test app has no database. Use buildDbTestApp() instead.');
  },
});

export function buildTestApp(
  options: { database?: DatabaseProbe; isProduction?: boolean; prisma?: PrismaClient } = {},
) {
  return createApp({
    config: { isProduction: options.isProduction ?? false, trustProxy: 0 },
    logger: silentLogger,
    database: options.database ?? fakeDatabase(),
    prisma: options.prisma ?? unusedPrisma,
    authenticator: headerAuthenticator,
  });
}

/**
 * Database-backed tests run when DATABASE_URL is configured (backend/.env.test).
 * CI sets REQUIRE_DB_TESTS=true so a missing database fails the build instead of
 * silently skipping.
 */
export const hasTestDatabase = Boolean(process.env['DATABASE_URL']);
if (!hasTestDatabase && process.env['REQUIRE_DB_TESTS'] === 'true') {
  throw new Error('REQUIRE_DB_TESTS=true but DATABASE_URL is not set for the test run.');
}
