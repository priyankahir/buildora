import {
  AUDIT_ACTIONS,
  AUDIT_ENTITY_TYPES,
  type AuditAction,
  type AuditEntityType,
  type AuditLogDto,
  type AuditLogQuery,
  type AuditValue,
  type CursorPageMeta,
} from '@buildora/shared';
import type { PrismaClient } from '../../database/prisma.js';
import { withTenant, type TenantScope } from '../../database/tenant.js';

function asFields(value: unknown): Record<string, AuditValue> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, AuditValue>)
    : null;
}

const isAction = (v: string): v is AuditAction => (AUDIT_ACTIONS as readonly string[]).includes(v);
const isEntity = (v: string): v is AuditEntityType =>
  (AUDIT_ENTITY_TYPES as readonly string[]).includes(v);

export function createAuditService(prisma: PrismaClient) {
  return {
    /** Newest first; keyset pagination on the time-ordered UUIDv7 id. */
    async list(
      scope: TenantScope,
      query: AuditLogQuery,
    ): Promise<{ items: AuditLogDto[]; meta: CursorPageMeta }> {
      const rows = await withTenant(prisma, scope, (tx) =>
        tx.auditLog.findMany({
          where: {
            organizationId: scope.organizationId,
            ...(query.action ? { action: query.action } : {}),
            ...(query.entityType ? { entityType: query.entityType } : {}),
            ...(query.actorMemberId ? { actorMemberId: query.actorMemberId } : {}),
            ...(query.cursor ? { id: { lt: query.cursor } } : {}),
          },
          orderBy: { id: 'desc' },
          take: query.pageSize + 1,
          select: {
            id: true,
            action: true,
            entityType: true,
            entityId: true,
            entityLabel: true,
            actorMemberId: true,
            actorName: true,
            before: true,
            after: true,
            ip: true,
            createdAt: true,
          },
        }),
      );
      const hasMore = rows.length > query.pageSize;
      const page = hasMore ? rows.slice(0, query.pageSize) : rows;
      return {
        meta: {
          pageSize: query.pageSize,
          hasMore,
          nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null,
        },
        items: page
          .filter((r) => isAction(r.action) && isEntity(r.entityType))
          .map((r) => ({
            id: r.id,
            action: r.action as AuditAction,
            entityType: r.entityType as AuditEntityType,
            entityId: r.entityId,
            entityLabel: r.entityLabel,
            actor:
              r.actorMemberId !== null
                ? { memberId: r.actorMemberId, name: r.actorName ?? 'Unknown' }
                : null,
            before: asFields(r.before),
            after: asFields(r.after),
            ip: r.ip,
            createdAt: r.createdAt.toISOString(),
          })),
      };
    },
  };
}

export type AuditService = ReturnType<typeof createAuditService>;
