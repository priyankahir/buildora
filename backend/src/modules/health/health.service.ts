import type { DatabaseProbe } from '../../database/database-probe.js';
import { ServiceUnavailableError } from '../../shared/errors/app-error.js';
import type { Redis } from '../../shared/redis.js';

export interface ReadinessReport {
  status: 'ok';
  checks: { database: 'ok'; redis: 'ok' | 'not_configured' };
}

const DEPENDENCY_TIMEOUT_MS = 2_000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Timed out after ${ms} ms`));
    }, ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

export function createHealthService(database: DatabaseProbe, redis: Redis | null = null) {
  return {
    /** Liveness: the process is up and serving requests. No dependency checks. */
    live(): { status: 'ok' } {
      return { status: 'ok' };
    },

    /** Readiness: dependencies needed to serve traffic are reachable. */
    async ready(): Promise<ReadinessReport> {
      try {
        await withTimeout(database.ping(), DEPENDENCY_TIMEOUT_MS);
        if (redis) await withTimeout(redis.ping(), DEPENDENCY_TIMEOUT_MS);
      } catch (error) {
        throw new ServiceUnavailableError('The service is not ready.', error);
      }
      return { status: 'ok', checks: { database: 'ok', redis: redis ? 'ok' : 'not_configured' } };
    },
  };
}

export type HealthService = ReturnType<typeof createHealthService>;
