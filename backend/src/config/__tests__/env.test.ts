import { describe, expect, it } from 'vitest';
import { ConfigError, parseConfig } from '../env.js';

const VALID = {
  DATABASE_URL: 'postgresql://buildora_app:secret-value@localhost:5432/buildora_dev',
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
    });
  });

  it('casts numeric and boolean strings', () => {
    const config = parseConfig({
      ...VALID,
      PORT: '5000',
      LOG_PRETTY: 'true',
      NODE_ENV: 'production',
    });
    expect(config.port).toBe(5000);
    expect(config.logPretty).toBe(true);
    expect(config.isProduction).toBe(true);
  });

  it('rejects a missing database URL', () => {
    expect(() => parseConfig({})).toThrow(ConfigError);
  });

  it('reports every problem without echoing secret values', () => {
    try {
      parseConfig({ DATABASE_URL: 'mysql://user:super-secret@host/db', PORT: 'not-a-port' });
      expect.fail('expected ConfigError');
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      const message = (error as ConfigError).message;
      expect(message).toContain('DATABASE_URL');
      expect(message).toContain('PORT');
      expect(message).not.toContain('super-secret');
      expect(message).not.toContain('not-a-port');
    }
  });

  it('rejects unknown NODE_ENV values', () => {
    expect(() => parseConfig({ ...VALID, NODE_ENV: 'staging' })).toThrow(ConfigError);
  });
});
