import cookieParser from 'cookie-parser';
import express, { Router, type Express } from 'express';
import helmet from 'helmet';
import type { AppConfig } from './config/env.js';
import type { DatabaseProbe } from './database/database-probe.js';
import type { PrismaClient } from './database/prisma.js';
import { apiDocsRouter } from './docs/openapi.js';
import { authenticate, type Authenticator } from './middlewares/authenticate.js';
import { csrfProtection } from './middlewares/csrf.js';
import { errorHandler } from './middlewares/error-handler.js';
import { notFoundHandler } from './middlewares/not-found.js';
import {
  createRateLimiter,
  DEFAULT_RATE_LIMITS,
  type RateLimitConfig,
} from './middlewares/rate-limit.js';
import { requestLogger } from './middlewares/request-logger.js';
import { resolveOrganization } from './middlewares/resolve-organization.js';
import { accountRoutes, authRoutes } from './modules/auth/auth.routes.js';
import { createAuthService } from './modules/auth/auth.service.js';
import { createAuthzService } from './modules/authz/authz.service.js';
import { createEmailService, type EmailTransport } from './modules/email/email.service.js';
import { healthRoutes } from './modules/health/health.routes.js';
import {
  organizationInvitationRoutes,
  publicInvitationRoutes,
} from './modules/invitations/invitations.routes.js';
import { createInvitationsService } from './modules/invitations/invitations.service.js';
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
import type { Redis } from './shared/redis.js';

export interface AppDependencies {
  config: AppConfig;
  logger: Logger;
  database: DatabaseProbe;
  prisma: PrismaClient;
  /** Resolves the signed-in user (session cookie in production). */
  authenticator: Authenticator;
  emailTransport: EmailTransport;
  /** Shared rate-limit counters; null → in-memory (single process). */
  redis: Redis | null;
  rateLimits?: Partial<RateLimitConfig>;
}

/** Maximum JSON body size. Files never pass through the API (direct S3 upload). */
export const JSON_BODY_LIMIT = '1mb';

/**
 * Assembles the Express application. Middleware order is security-relevant
 * (docs/ARCHITECTURE.md §4.3): headers → logging → body limits → cookies →
 * rate limiting → CSRF → routes (authenticate → organization → permission).
 */
export function createApp(deps: AppDependencies): Express {
  const { config, logger, database, prisma, redis } = deps;
  const limits = { ...DEFAULT_RATE_LIMITS, ...deps.rateLimits };
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);

  app.use(helmet());
  app.use(requestLogger(logger));
  app.use(express.json({ limit: JSON_BODY_LIMIT }));
  app.use(cookieParser());

  // Services (one instance per app; stateless apart from the permission cache).
  const email = createEmailService(deps.emailTransport, config.email.from, logger);
  const authz = createAuthzService();
  const securityEvents = createSecurityEventsService(prisma, logger);
  const organizations = createOrganizationsService(prisma);
  const authService = createAuthService({ prisma, config, email, securityEvents, logger });
  const invitations = createInvitationsService({ prisma, config, email });
  const accessDeps = { prisma, authz, securityEvents };
  const organizationsController = createOrganizationsController(organizations);
  const rolesService = createRolesService(prisma);

  const requireAuth = authenticate(deps.authenticator);
  const authLimiter = createRateLimiter(redis, 'auth', limits.auth);

  // Tenant routes: EVERYTHING mounted here runs after authentication and the
  // membership check, so handlers always have a verified tenant context.
  const tenant = Router();
  tenant.use(requireAuth, resolveOrganization(accessDeps));
  tenant.use('/', currentOrganizationRoutes(organizationsController));
  tenant.use('/members', membersRoutes(createMembersService(prisma)));
  tenant.use('/roles', rolesRoutes(rolesService));
  tenant.use('/invitations', organizationInvitationRoutes(invitations));

  const v1 = Router();
  v1.use('/health', healthRoutes(database, redis));
  v1.use('/auth', authLimiter, authRoutes(authService, config, deps.authenticator));
  v1.use('/invitations', authLimiter, publicInvitationRoutes(invitations, requireAuth));
  v1.use(
    '/me',
    requireAuth,
    accountRoutes(authService),
    meRoutes(createMeService({ ...accessDeps, organizations })),
  );
  v1.use('/permissions', requireAuth, permissionsRoutes(rolesService));
  v1.use('/organizations', requireAuth, organizationCreationRoutes(organizationsController));
  v1.use('/organization', tenant);

  const api = Router();
  api.use(createRateLimiter(redis, 'api', limits.api));
  api.use(csrfProtection(config));
  api.use('/v1', v1);
  if (!config.isProduction) {
    api.use('/docs', apiDocsRouter());
  }

  app.use('/api', api);
  app.use(notFoundHandler);
  app.use(errorHandler(logger));
  return app;
}
