import { pino } from 'pino';
import { createApp } from '../app.js';
import type { DatabaseProbe, DatabaseRoleInfo } from '../database/database-probe.js';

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

export function buildTestApp(options: { database?: DatabaseProbe; isProduction?: boolean } = {}) {
  return createApp({
    config: { isProduction: options.isProduction ?? false, trustProxy: 0 },
    logger: silentLogger,
    database: options.database ?? fakeDatabase(),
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
