import { describe, expect, it } from 'vitest';
import { ConfigError, parseConfig } from '../env.js';

const VALID = {
  DATABASE_URL: 'postgresql://buildora_app:secret-value@localhost:5432/buildora_dev',
  APP_ORIGIN: 'http://localhost:3000',
  JWT_ACCESS_SECRET: 'a-very-long-random-secret-for-tests-only-123456',
  MFA_ENCRYPTION_KEY: 'ab'.repeat(32),
  KYC_ENCRYPTION_KEY: 'cd'.repeat(32),
};

const PRODUCTION = {
  ...VALID,
  NODE_ENV: 'production',
  APP_ORIGIN: 'https://app.buildora.example',
  REDIS_URL: 'redis://cache:6379',
};

describe('parseConfig', () => {
  it('applies safe defaults', () => {
    const config = parseConfig({ ...VALID });
    expect(config).toMatchObject({
      nodeEnv: 'development',
      isProduction: false,
      port: 4000,
      logLevel: 'info',
      trustProxy: 0,
      databasePoolMax: 10,
      auth: {
        accessTokenTtlSeconds: 600,
        refreshTokenTtlDays: 14,
        sessionAbsoluteDays: 30,
        cookieSecure: true,
      },
      email: { transport: 'file' },
    });
  });

  it('casts numeric and boolean strings', () => {
    const config = parseConfig({ ...PRODUCTION, PORT: '5000', LOG_PRETTY: 'true' });
    expect(config.port).toBe(5000);
    expect(config.logPretty).toBe(true);
    expect(config.isProduction).toBe(true);
  });

  it('rejects a missing database URL', () => {
    expect(() => parseConfig({})).toThrow(ConfigError);
  });

  it('reports every problem without echoing secret values', () => {
    try {
      parseConfig({
        ...VALID,
        DATABASE_URL: 'mysql://user:super-secret@host/db',
        PORT: 'not-a-port',
        JWT_ACCESS_SECRET: 'short-secret',
      });
      expect.fail('expected ConfigError');
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      const message = (error as ConfigError).message;
      expect(message).toContain('DATABASE_URL');
      expect(message).toContain('PORT');
      expect(message).toContain('JWT_ACCESS_SECRET');
      expect(message).not.toContain('super-secret');
      expect(message).not.toContain('not-a-port');
      expect(message).not.toContain('short-secret');
    }
  });

  it('rejects unknown NODE_ENV values', () => {
    expect(() => parseConfig({ ...VALID, NODE_ENV: 'staging' })).toThrow(ConfigError);
  });

  it('production requires Redis and an https origin', () => {
    expect(() => parseConfig({ ...PRODUCTION, REDIS_URL: '' })).toThrow(/REDIS_URL/);
    expect(() => parseConfig({ ...PRODUCTION, APP_ORIGIN: 'http://app.buildora.example' })).toThrow(
      /https/,
    );
    expect(() => parseConfig({ ...PRODUCTION, EMAIL_TRANSPORT: 'memory' })).toThrow(
      /EMAIL_TRANSPORT/,
    );
  });

  it('forces secure cookies in production whatever the environment says', () => {
    expect(parseConfig({ ...PRODUCTION, COOKIE_SECURE: 'false' }).auth.cookieSecure).toBe(true);
    expect(parseConfig({ ...VALID, COOKIE_SECURE: 'false' }).auth.cookieSecure).toBe(false);
  });
});
