import { Router } from 'express';
import type { DatabaseProbe } from '../../database/database-probe.js';
import type { Redis } from '../../shared/redis.js';
import { createHealthController } from './health.controller.js';
import { createHealthService } from './health.service.js';

/** Public, unauthenticated health endpoints used by load balancers and monitors. */
export function healthRoutes(database: DatabaseProbe, redis: Redis | null = null): Router {
  const controller = createHealthController(createHealthService(database, redis));
  const router = Router();
  router.get('/live', controller.live);
  router.get('/ready', controller.ready);
  return router;
}
