import type { RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import { RedisStore, type RedisReply } from 'rate-limit-redis';
import { ErrorCode } from '@buildora/shared';
import { AppError } from '../shared/errors/app-error.js';
import type { Redis } from '../shared/redis.js';

export interface RateLimitRule {
  windowMs: number;
  limit: number;
}

export interface RateLimitConfig {
  /** Every API request, per IP. */
  api: RateLimitRule;
  /** Sign-in, registration, password and email-link endpoints, per IP. */
  auth: RateLimitRule;
}

export const DEFAULT_RATE_LIMITS: RateLimitConfig = {
  api: { windowMs: 60_000, limit: 300 },
  auth: { windowMs: 15 * 60_000, limit: 20 },
};

/**
 * Rate limiter backed by Redis/Memurai when available, so every API instance shares
 * the same counters. Without Redis (local dev, tests) counters live in memory.
 */
export function createRateLimiter(
  redis: Redis | null,
  name: string,
  rule: RateLimitRule,
): RequestHandler {
  return rateLimit({
    windowMs: rule.windowMs,
    limit: rule.limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    ...(redis
      ? {
          store: new RedisStore({
            prefix: `rl:${name}:`,
            sendCommand: (...args: string[]) =>
              redis.call(args[0] ?? '', ...args.slice(1)) as Promise<RedisReply>,
          }),
        }
      : {}),
    handler: (_req, _res, next) => {
      next(
        new AppError(
          ErrorCode.RATE_LIMITED,
          'Too many requests. Please wait a moment and try again.',
        ),
      );
    },
  });
}
