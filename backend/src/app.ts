import express, { Router, type Express } from 'express';
import helmet from 'helmet';
import type { AppConfig } from './config/env.js';
import type { DatabaseProbe } from './database/database-probe.js';
import type { PrismaClient } from './database/prisma.js';
import { apiDocsRouter } from './docs/openapi.js';
import { authenticate, type Authenticator } from './middlewares/authenticate.js';
import { errorHandler } from './middlewares/error-handler.js';
import { notFoundHandler } from './middlewares/not-found.js';
import { requestLogger } from './middlewares/request-logger.js';
import { resolveOrganization } from './middlewares/resolve-organization.js';
import { createAuthzService } from './modules/authz/authz.service.js';
import { healthRoutes } from './modules/health/health.routes.js';
import { meRoutes } from './modules/me/me.routes.js';
import { createMeService } from './modules/me/me.service.js';
import { membersRoutes } from './modules/members/members.routes.js';
import { createMembersService } from './modules/members/members.service.js';
import { createOrganizationsController } from './modules/organizations/organizations.controller.js';
import {
  currentOrganizationRoutes,
  organizationCreationRoutes,
} from './modules/organizations/organizations.routes.js';
import { createOrganizationsService } from './modules/organizations/organizations.service.js';
import { permissionsRoutes, rolesRoutes } from './modules/roles/roles.routes.js';
import { createRolesService } from './modules/roles/roles.service.js';
import { createSecurityEventsService } from './modules/security-events/security-events.service.js';
import type { Logger } from './shared/logger.js';

export interface AppDependencies {
  config: Pick<AppConfig, 'isProduction' | 'trustProxy'>;
  logger: Logger;
  database: DatabaseProbe;
  prisma: PrismaClient;
  /** Phase 4 supplies session-based authentication; until then nobody is signed in. */
  authenticator: Authenticator;
}

/** Maximum JSON body size. Files never pass through the API (direct S3 upload). */
export const JSON_BODY_LIMIT = '1mb';

/**
 * Assembles the Express application. Middleware order is security-relevant
 * (docs/ARCHITECTURE.md §4.3); later phases insert CSRF and rate limiting at the
 * marked points.
 */
export function createApp(deps: AppDependencies): Express {
  const { config, logger, database, prisma } = deps;
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);

  app.use(helmet());
  app.use(requestLogger(logger));
  app.use(express.json({ limit: JSON_BODY_LIMIT }));
  // Phase 4: cookie parser, CSRF protection, rate limiting.

  // Services (one instance per app; stateless apart from the permission cache).
  const authz = createAuthzService();
  const securityEvents = createSecurityEventsService(prisma, logger);
  const organizations = createOrganizationsService(prisma);
  const accessDeps = { prisma, authz, securityEvents };
  const organizationsController = createOrganizationsController(organizations);

  const requireAuth = authenticate(deps.authenticator);

  // Tenant routes: EVERYTHING mounted here runs after authentication and the
  // membership check, so handlers always have a verified tenant context.
  const tenant = Router();
  tenant.use(requireAuth, resolveOrganization(accessDeps));
  tenant.use('/', currentOrganizationRoutes(organizationsController));
  tenant.use('/members', membersRoutes(createMembersService(prisma)));
  tenant.use('/roles', rolesRoutes(createRolesService(prisma)));

  const v1 = Router();
  v1.use('/health', healthRoutes(database));
  v1.use('/me', requireAuth, meRoutes(createMeService({ ...accessDeps, organizations })));
  v1.use('/permissions', requireAuth, permissionsRoutes(createRolesService(prisma)));
  v1.use('/organizations', requireAuth, organizationCreationRoutes(organizationsController));
  v1.use('/organization', tenant);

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
