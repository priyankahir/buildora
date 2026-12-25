import type { RequestHandler } from 'express';
import type { HealthService } from './health.service.js';

export function createHealthController(service: HealthService) {
  const live: RequestHandler = (_req, res) => {
    res.set('Cache-Control', 'no-store').json({ data: service.live() });
  };

  const ready: RequestHandler = async (req, res) => {
    try {
      res.set('Cache-Control', 'no-store').json({ data: await service.ready() });
    } catch (error) {
      // Log the underlying cause here; the client only sees a generic 503.
      req.log.warn(
        { err: error instanceof Error ? error.cause : undefined },
        'Readiness check failed',
      );
      throw error;
    }
  };

  return { live, ready };
}
