import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Request } from 'express';
import { pino } from 'pino';
import type { Test } from 'supertest';
import { createApp, type AppDependencies } from '../app.js';
import type { AppConfig } from '../config/env.js';
import type { DatabaseProbe, DatabaseRoleInfo } from '../database/database-probe.js';
import type { PrismaClient } from '../database/prisma.js';
import type { Authenticator } from '../middlewares/authenticate.js';
import { memoryTransport } from '../modules/email/email.service.js';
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

/** A complete config for tests (plain HTTP, memory email, insecure-cookie names). */
export function testConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    nodeEnv: 'test',
    isProduction: false,
    port: 0,
    logLevel: 'silent',
    logPretty: false,
    trustProxy: 0,
    databaseUrl: process.env['DATABASE_URL'] ?? 'postgresql://unused/unused',
    databasePoolMax: 5,
    appOrigin: 'http://localhost:3000',
    auth: {
      jwtAccessSecret: 'test-only-secret-that-is-long-enough-to-be-valid-0001',
      accessTokenTtlSeconds: 600,
      refreshTokenTtlDays: 14,
      sessionAbsoluteDays: 30,
      cookieSecure: false,
    },
    mfa: { encryptionKey: '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff' },
    kyc: { encryptionKey: 'ffeeddccbbaa99887766554433221100ffeeddccbbaa99887766554433221100' },
    redisUrl: undefined,
    email: { transport: 'memory', from: 'Buildora <test@buildora.local>', fileDir: 'tmp/mail' },
    storage: {
      driver: 'local',
      localDir: join(tmpdir(), 'buildora-test-storage'),
      s3Bucket: undefined,
      s3Region: undefined,
    },
    ...overrides,
  };
}

export const TEST_USER_HEADER = 'x-test-user-id';
/** Test-only: claim the caller has two-factor authentication (organizations may require it). */
export const TEST_MFA_HEADER = 'x-test-mfa';
export const TEST_CSRF = 'test-csrf-token-value';

/**
 * TEST-ONLY authenticator: trusts a user id in a header. It exists only under
 * src/test and is never wired into the real server (which uses session cookies).
 */
export const headerAuthenticator: Authenticator = (req: Request) => {
  const userId = req.get(TEST_USER_HEADER);
  return Promise.resolve(
    isUuid(userId)
      ? { userId, sessionId: null, mfaEnabled: req.get(TEST_MFA_HEADER) === 'yes' }
      : null,
  );
};

/** Add the double-submit CSRF cookie + header a real browser client would send. */
export function withCsrf(test: Test, extraCookies: string[] = []): Test {
  return test
    .set('Cookie', [`bld_csrf=${TEST_CSRF}`, ...extraCookies])
    .set('X-CSRF-Token', TEST_CSRF);
}

/** A Prisma stand-in for tests that never reach the database. */
const unusedPrisma = new Proxy({} as PrismaClient, {
  get() {
    throw new Error('This test app has no database. Use buildDbTestApp() instead.');
  },
});

export function buildTestApp(
  options: Partial<Omit<AppDependencies, 'config'>> & {
    isProduction?: boolean;
    config?: AppConfig;
  } = {},
) {
  const { isProduction, config, ...rest } = options;
  return createApp({
    config: config ?? testConfig({ isProduction: isProduction ?? false }),
    logger: silentLogger,
    database: fakeDatabase(),
    prisma: unusedPrisma,
    authenticator: headerAuthenticator,
    emailTransport: memoryTransport(),
    redis: null,
    rateLimits: {
      api: { windowMs: 60_000, limit: 100_000 },
      auth: { windowMs: 60_000, limit: 100_000 },
    },
    ...rest,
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
