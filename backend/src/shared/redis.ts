import { Redis } from 'ioredis';
import type { Logger } from './logger.js';

export type { Redis };

/**
 * Redis (Memurai locally) client for shared rate-limit counters. Optional outside
 * production: without it, rate limits use per-process memory (fine for one dev server).
 */
export function createRedis(url: string, logger: Logger): Redis {
  const client = new Redis(url, {
    lazyConnect: true,
    maxRetriesPerRequest: 2,
    enableOfflineQueue: false,
    connectionName: 'buildora-api',
  });
  client.on('error', (err: Error) => {
    logger.warn({ err: err.message }, 'Redis error');
  });
  return client;
}
