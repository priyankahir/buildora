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
import { TenantRouteRegistry, type RegisteredRoute } from './middlewares/route-registry.js';
import { resolveOrganization } from './middlewares/resolve-organization.js';
import { auditRoutes } from './modules/audit/audit.routes.js';
import { createAuditService } from './modules/audit/audit.service.js';
import { accountRoutes, authRoutes } from './modules/auth/auth.routes.js';
import { createAuthService } from './modules/auth/auth.service.js';
import { createAuthzService } from './modules/authz/authz.service.js';
import { bookingsRoutes, paymentPlansRoutes } from './modules/bookings/bookings.routes.js';
import { createBookingsService } from './modules/bookings/bookings.service.js';
import { createPaymentPlansService } from './modules/bookings/payment-plans.service.js';
import { crmRoutes } from './modules/crm/crm.routes.js';
import { ledgerRoutes } from './modules/finance/ledger.routes.js';
import { receivablesRoutes } from './modules/finance/receivables.routes.js';
import { createCrmService } from './modules/crm/crm.service.js';
import { customersRoutes } from './modules/customers/customers.routes.js';
import { createApprovalRulesService } from './modules/approvals/approval-rules.service.js';
import { approvalRulesRoutes, approvalsRoutes } from './modules/approvals/approvals.routes.js';
import { createApprovalsService } from './modules/approvals/approvals.service.js';
import { stockRoutes } from './modules/stock/stock.routes.js';
import { stockAdjustmentApprovalHandler } from './modules/stock/stock-documents.service.js';
import {
  createExpenseClaimsService,
  expenseClaimApprovalHandler,
} from './modules/payables/expense-claims.service.js';
import { payablesRoutes } from './modules/payables/payables.routes.js';
import {
  createVendorBillsService,
  vendorBillApprovalHandler,
} from './modules/payables/vendor-bills.service.js';
import {
  createVendorPaymentsService,
  vendorPaymentApprovalHandler,
} from './modules/payables/vendor-payments.service.js';
import { procurementRoutes } from './modules/procurement/procurement.routes.js';
import {
  createPurchaseOrdersService,
  purchaseOrderApprovalHandler,
} from './modules/procurement/purchase-orders.service.js';
import {
  createPurchaseRequestsService,
  purchaseRequestApprovalHandler,
} from './modules/procurement/purchase-requests.service.js';
import { createStockService } from './modules/stock/stock.service.js';
import { vendorsRoutes } from './modules/vendors/vendors.routes.js';
import { createVendorsService } from './modules/vendors/vendors.service.js';
import { createCustomersService } from './modules/customers/customers.service.js';
import { dashboardRoutes } from './modules/dashboard/dashboard.routes.js';
import { createDashboardService } from './modules/dashboard/dashboard.service.js';
import { createDocumentsController } from './modules/documents/documents.controller.js';
import { documentsRoutes, fileRoutes, pdfRoutes } from './modules/documents/documents.routes.js';
import { createDocumentsService } from './modules/documents/documents.service.js';
import { createNoopScanner, type FileScanner } from './modules/documents/file-checks.js';
import { createPdfDocumentsService } from './modules/documents/pdf-documents.service.js';
import {
  createFileStorage,
  createFileUrlSigner,
  type FileStorage,
} from './modules/documents/storage/index.js';
import { createEmailService, type EmailTransport } from './modules/email/email.service.js';
import { impersonationRoutes } from './modules/impersonation/impersonation.routes.js';
import { createImpersonationService } from './modules/impersonation/impersonation.service.js';
import { healthRoutes } from './modules/health/health.routes.js';
import {
  organizationInvitationRoutes,
  publicInvitationRoutes,
} from './modules/invitations/invitations.routes.js';
import { createInvitationsService } from './modules/invitations/invitations.service.js';
import { inventoryRoutes } from './modules/inventory/inventory.routes.js';
import { createInventoryService } from './modules/inventory/inventory.service.js';
import { meRoutes } from './modules/me/me.routes.js';
import { createMfaService } from './modules/mfa/mfa.service.js';
import { createMeService } from './modules/me/me.service.js';
import { membersRoutes } from './modules/members/members.routes.js';
import { createMembersService } from './modules/members/members.service.js';
import { createOrganizationsController } from './modules/organizations/organizations.controller.js';
import {
  currentOrganizationRoutes,
  organizationCreationRoutes,
} from './modules/organizations/organizations.routes.js';
import { createOrganizationsService } from './modules/organizations/organizations.service.js';
import { organizationProfileRoutes } from './modules/organizations/profile.routes.js';
import { createOrganizationProfileService } from './modules/organizations/profile.service.js';
import { projectsRoutes } from './modules/projects/projects.routes.js';
import { createProjectsService } from './modules/projects/projects.service.js';
import { permissionsRoutes, rolesRoutes } from './modules/roles/roles.routes.js';
import { createRolesService } from './modules/roles/roles.service.js';
import {
  sampleCreationRoutes,
  sampleTenantRoutes,
} from './modules/sample-data/sample-data.routes.js';
import { createSampleDataService } from './modules/sample-data/sample-data.service.js';
import { createSecurityEventsService } from './modules/security-events/security-events.service.js';
import type { Logger } from './shared/logger.js';
import type { Redis } from './shared/redis.js';
import { createSecretBox } from './shared/secret-box.js';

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
  /** File storage override (tests); default: the configured driver. */
  fileStorage?: FileStorage;
  /** Malware scanner override (tests); default: none (signature checks still run). */
  fileScanner?: FileScanner;
}

/**
 * Maximum JSON body size. In production files never pass through the API (direct S3
 * upload); the local development driver's PUT is read with its own exact-size limit.
 */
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
  const mfa = createMfaService({ prisma, config, email, securityEvents });
  const authService = createAuthService({ prisma, config, email, securityEvents, mfa, logger });
  const invitations = createInvitationsService({ prisma, config, email });
  const accessDeps = { prisma, authz, securityEvents };
  const organizationsController = createOrganizationsController(organizations);
  const rolesService = createRolesService(prisma);
  const sampleData = createSampleDataService({
    prisma,
    organizations,
    authz,
    kycBox: createSecretBox(config.kyc.encryptionKey),
  });
  const fileSigner = createFileUrlSigner(config.auth.jwtAccessSecret);
  const storage = deps.fileStorage ?? createFileStorage(config, fileSigner);
  const documentsController = createDocumentsController(
    createDocumentsService({
      prisma,
      storage,
      signer: fileSigner,
      scanner: deps.fileScanner ?? createNoopScanner(logger, config.isProduction),
    }),
  );

  const requireAuth = authenticate(deps.authenticator);
  const authLimiter = createRateLimiter(redis, 'auth', limits.auth);

  // Tenant routes: EVERYTHING mounted here runs after authentication and the
  // membership check, so handlers always have a verified tenant context.
  // Every tenant router is mounted through the registry; a route without a declared
  // permission guard stops the app from starting (deny by default, test AC-02).
  const tenant = Router();
  tenant.use(requireAuth, resolveOrganization(accessDeps));
  const registry = new TenantRouteRegistry();
  registry.mount(tenant, '/', currentOrganizationRoutes(organizationsController));
  registry.mount(tenant, '/members', membersRoutes(createMembersService(prisma)));
  registry.mount(
    tenant,
    '/impersonation',
    impersonationRoutes(createImpersonationService({ prisma, authz, email })),
  );
  registry.mount(tenant, '/roles', rolesRoutes(rolesService));
  registry.mount(tenant, '/invitations', organizationInvitationRoutes(invitations));
  registry.mount(tenant, '/audit-logs', auditRoutes(createAuditService(prisma)));
  registry.mount(tenant, '/projects', projectsRoutes(createProjectsService(prisma)));
  registry.mount(tenant, '/', inventoryRoutes(createInventoryService(prisma)));
  registry.mount(tenant, '/crm', crmRoutes(createCrmService(prisma)));
  registry.mount(
    tenant,
    '/customers',
    customersRoutes(
      createCustomersService({ prisma, kycBox: createSecretBox(config.kyc.encryptionKey) }),
    ),
  );
  // Vendor bank account numbers are sensitive identifiers like PAN: same key.
  registry.mount(
    tenant,
    '/vendors',
    vendorsRoutes(
      createVendorsService({ prisma, bankBox: createSecretBox(config.kyc.encryptionKey) }),
    ),
  );
  registry.mount(tenant, '/stock', stockRoutes(createStockService(prisma)));
  registry.mount(
    tenant,
    '/procurement',
    procurementRoutes(createPurchaseRequestsService(prisma), createPurchaseOrdersService(prisma)),
  );
  registry.mount(
    tenant,
    '/payables',
    payablesRoutes(
      createVendorBillsService(prisma),
      createVendorPaymentsService(prisma),
      createExpenseClaimsService(prisma),
    ),
  );
  registry.mount(
    tenant,
    '/approvals',
    approvalsRoutes(
      createApprovalsService({
        prisma,
        handlers: {
          STOCK_ADJUSTMENT: stockAdjustmentApprovalHandler,
          PURCHASE_REQUEST: purchaseRequestApprovalHandler,
          PURCHASE_ORDER: purchaseOrderApprovalHandler,
          VENDOR_BILL: vendorBillApprovalHandler,
          VENDOR_PAYMENT: vendorPaymentApprovalHandler,
          EXPENSE_CLAIM: expenseClaimApprovalHandler,
        },
      }),
    ),
  );
  registry.mount(
    tenant,
    '/approval-rules',
    approvalRulesRoutes(createApprovalRulesService(prisma)),
  );
  registry.mount(tenant, '/payment-plans', paymentPlansRoutes(createPaymentPlansService(prisma)));
  registry.mount(tenant, '/bookings', bookingsRoutes(createBookingsService(prisma)));
  registry.mount(tenant, '/finance', receivablesRoutes(prisma));
  registry.mount(tenant, '/finance', ledgerRoutes(prisma));
  registry.mount(
    tenant,
    '/profile',
    organizationProfileRoutes(createOrganizationProfileService(prisma)),
  );
  registry.mount(tenant, '/documents', documentsRoutes(documentsController));
  registry.mount(tenant, '/dashboard', dashboardRoutes(createDashboardService(prisma)));
  registry.mount(tenant, '/sample', sampleTenantRoutes(sampleData));
  registry.mount(tenant, '/', pdfRoutes(createPdfDocumentsService({ prisma, storage, email })));
  const tenantRoutes: RegisteredRoute[] = registry.assertGuarded();
  app.locals['tenantRoutes'] = tenantRoutes;

  const v1 = Router();
  v1.use('/health', healthRoutes(database, redis));
  v1.use('/auth', authLimiter, authRoutes(authService, config, deps.authenticator));
  v1.use('/invitations', authLimiter, publicInvitationRoutes(invitations, requireAuth));
  // Password and two-factor changes get the strict limiter too (guessing protection).
  v1.use('/me/password', authLimiter);
  v1.use('/me/mfa', authLimiter);
  v1.use(
    '/me',
    requireAuth,
    accountRoutes(authService, mfa),
    meRoutes(createMeService({ ...accessDeps, organizations })),
  );
  v1.use('/permissions', requireAuth, permissionsRoutes(rolesService));
  // Generating a sample is heavy: the strict limiter applies.
  v1.use('/organizations/sample', authLimiter);
  v1.use('/organizations', requireAuth, sampleCreationRoutes(sampleData));
  v1.use('/organizations', requireAuth, organizationCreationRoutes(organizationsController));
  v1.use('/organization', tenant);
  // Signed file links of the local storage driver (the token is the authorisation).
  v1.use('/files', fileRoutes(documentsController));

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
