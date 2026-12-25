import express, { Router, type Express } from 'express';
import helmet from 'helmet';
import type { AppConfig } from './config/env.js';
import type { DatabaseProbe } from './database/database-probe.js';
import { apiDocsRouter } from './docs/openapi.js';
import { errorHandler } from './middlewares/error-handler.js';
import { notFoundHandler } from './middlewares/not-found.js';
import { requestLogger } from './middlewares/request-logger.js';
import { healthRoutes } from './modules/health/health.routes.js';
import type { Logger } from './shared/logger.js';

export interface AppDependencies {
  config: Pick<AppConfig, 'isProduction' | 'trustProxy'>;
  logger: Logger;
  database: DatabaseProbe;
}

/** Maximum JSON body size. Files never pass through the API (direct S3 upload). */
export const JSON_BODY_LIMIT = '1mb';

/**
 * Assembles the Express application. Middleware order is security-relevant
 * (docs/ARCHITECTURE.md §4.3); later phases insert auth, CSRF and rate limiting
 * at the marked points.
 */
export function createApp({ config, logger, database }: AppDependencies): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);

  app.use(helmet());
  app.use(requestLogger(logger));
  app.use(express.json({ limit: JSON_BODY_LIMIT }));
  // Phase 4: cookie parser, CSRF protection, rate limiting.

  const v1 = Router();
  v1.use('/health', healthRoutes(database));
  // Phase 2+: authenticated, tenant-scoped module routers are mounted here.

  const api = Router();
  api.use('/v1', v1);
  if (!config.isProduction) {
    api.use('/docs', apiDocsRouter());
  }

  app.use('/api', api);
  app.use(notFoundHandler);
  app.use(errorHandler(logger));
  return app;
}
