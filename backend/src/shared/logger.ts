import { pino, type Logger } from 'pino';
import type { AppConfig } from '../config/env.js';

export type { Logger };

/**
 * Paths whose values must never reach logs (docs/SECURITY.md §4).
 * Extend this list whenever a new sensitive field is introduced.
 */
export const REDACT_PATHS = [
  'req.headers.cookie',
  'req.headers.authorization',
  'req.headers["x-csrf-token"]',
  'res.headers["set-cookie"]',
  '*.password',
  '*.passwordHash',
  '*.token',
  '*.accessToken',
  '*.refreshToken',
  '*.secret',
  '*.pan',
  '*.aadhaar',
  // KYC request bodies (PUT /customers/:id/kyc) if a request is ever logged with its body.
  'req.body.pan',
  'req.body.aadhaar',
  'databaseUrl',
];

export function createLogger(
  config: Pick<AppConfig, 'logLevel' | 'logPretty' | 'isProduction'>,
): Logger {
  return pino({
    level: config.logLevel,
    redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
    base: { service: 'buildora-api' },
    timestamp: pino.stdTimeFunctions.isoTime,
    ...(config.logPretty && !config.isProduction
      ? {
          transport: {
            target: 'pino-pretty',
            options: { colorize: true, translateTime: 'SYS:HH:MM:ss' },
          },
        }
      : {}),
  });
}
