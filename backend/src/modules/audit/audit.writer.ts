import type { AuditAction, AuditEntityType, AuditValue } from '@buildora/shared';
import type { TenantTx } from '../../database/tenant.js';
import type { TenantContext } from '../../types/context.js';

export type AuditFields = Record<string, AuditValue>;

export interface AuditEntry {
  action: AuditAction;
  entityType: AuditEntityType;
  entityId?: string | null;
  entityLabel?: string | null;
  before?: AuditFields | null;
  after?: AuditFields | null;
}

export type AuditActor = Pick<
  TenantContext,
  'organizationId' | 'memberId' | 'memberName' | 'requestId' | 'ip' | 'userAgent'
>;

/**
 * Write an audit record (docs/SECURITY.md §8). Call it INSIDE the transaction that
 * makes the change: if the change rolls back, so does its audit record, and a change
 * can never be committed without one.
 *
 * Never pass secrets (passwords, tokens, MFA secrets) in `before`/`after`.
 */
export async function writeAudit(
  tx: TenantTx,
  actor: AuditActor,
  entry: AuditEntry,
): Promise<void> {
  await tx.auditLog.create({
    data: {
      organizationId: actor.organizationId,
      actorType: 'MEMBER',
      actorMemberId: actor.memberId,
      actorName: actor.memberName.slice(0, 150),
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      entityLabel: entry.entityLabel?.slice(0, 250) ?? null,
      ...(entry.before ? { before: entry.before } : {}),
      ...(entry.after ? { after: entry.after } : {}),
      ip: actor.ip,
      userAgent: actor.userAgent,
      requestId: actor.requestId?.slice(0, 64) ?? null,
    },
    select: { id: true },
  });
}

/**
 * Keep only the fields whose value changed. Returns null when nothing changed, so
 * callers can skip writing an empty audit record.
 */
export function diffFields(
  before: AuditFields,
  after: AuditFields,
): { before: AuditFields; after: AuditFields } | null {
  const b: AuditFields = {};
  const a: AuditFields = {};
  for (const key of Object.keys(after)) {
    if (JSON.stringify(before[key] ?? null) !== JSON.stringify(after[key] ?? null)) {
      b[key] = before[key] ?? null;
      a[key] = after[key] ?? null;
    }
  }
  return Object.keys(a).length > 0 ? { before: b, after: a } : null;
}
