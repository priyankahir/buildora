import type { Request } from 'express';
import type { PrismaClient } from '../../database/prisma.js';
import type { Logger } from '../../shared/logger.js';

export type SecurityEventType =
  'CROSS_TENANT_ACCESS_ATTEMPT' | 'INACTIVE_ORGANIZATION_ACCESS' | 'PERMISSION_DENIED';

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
    async record(req: Request, event: SecurityEventInput): Promise<void> {
      try {
        // createMany issues a plain INSERT without RETURNING: the app role has INSERT
        // but deliberately no SELECT on this table, so `create` would be refused.
        await prisma.securityEvent.createMany({
          data: {
            type: event.type,
            organizationId: event.organizationId ?? null,
            userId: event.userId ?? null,
            ip: req.ip?.slice(0, 45) ?? null,
            userAgent: req.get('user-agent')?.slice(0, 500) ?? null,
            requestId: typeof req.id === 'string' ? req.id.slice(0, 64) : null,
            ...(event.metadata ? { metadata: event.metadata } : {}),
          },
        });
      } catch (err) {
        logger.error({ err, type: event.type }, 'Failed to record security event');
      }
    },
  };
}

export type SecurityEventsService = ReturnType<typeof createSecurityEventsService>;
