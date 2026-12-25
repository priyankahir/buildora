import type { PrismaClient } from '../../database/prisma.js';
import type { Logger } from '../../shared/logger.js';
import type { RequestMeta } from '../../shared/request-meta.js';

export type SecurityEventType =
  | 'CROSS_TENANT_ACCESS_ATTEMPT'
  | 'INACTIVE_ORGANIZATION_ACCESS'
  | 'PERMISSION_DENIED'
  | 'LOGIN_FAILED'
  | 'LOGIN_LOCKED_OUT'
  | 'LOGIN_SUCCEEDED'
  | 'REFRESH_TOKEN_REUSE'
  | 'PASSWORD_RESET'
  | 'PASSWORD_CHANGED'
  | 'SESSION_REVOKED'
  | 'PRIVILEGE_ESCALATION_ATTEMPT'
  | 'MFA_ENABLED'
  | 'MFA_DISABLED'
  | 'MFA_FAILED'
  | 'MFA_RECOVERY_CODE_USED'
  | 'MFA_RECOVERY_CODES_REGENERATED'
  | 'MFA_REQUIRED_BLOCKED';

export interface SecurityEventInput {
  type: SecurityEventType;
  organizationId?: string | null;
  userId?: string | null;
  metadata?: Record<string, string | number | boolean | null>;
}

/**
 * Append-only security log (docs/SECURITY.md §8). The app role can INSERT but not
 * read these rows. Recording never breaks the request: failures are logged instead.
 */
export function createSecurityEventsService(prisma: PrismaClient, logger: Logger) {
  return {
    async record(meta: RequestMeta, event: SecurityEventInput): Promise<void> {
      try {
        // createMany issues a plain INSERT without RETURNING: the app role has INSERT
        // but deliberately no SELECT on this table, so `create` would be refused.
        await prisma.securityEvent.createMany({
          data: {
            type: event.type,
            organizationId: event.organizationId ?? null,
            userId: event.userId ?? null,
            ip: meta.ip,
            userAgent: meta.userAgent,
            requestId: meta.requestId,
            metadata: { method: meta.method, path: meta.path, ...event.metadata },
          },
        });
      } catch (err) {
        logger.error({ err, type: event.type }, 'Failed to record security event');
      }
    },
  };
}

export type SecurityEventsService = ReturnType<typeof createSecurityEventsService>;
