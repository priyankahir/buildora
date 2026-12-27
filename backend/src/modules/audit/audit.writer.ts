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
 * Audit record for something the SYSTEM did (e.g. a hold that ran out), noticed while
 * serving some member's request. The actor is "System", never that member.
 */
export async function writeSystemAudit(
  tx: TenantTx,
  organizationId: string,
  entry: AuditEntry,
): Promise<void> {
  await tx.auditLog.create({
    data: {
      organizationId,
      actorType: 'SYSTEM',
      actorMemberId: null,
      actorName: 'System',
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      entityLabel: entry.entityLabel?.slice(0, 250) ?? null,
      ...(entry.before ? { before: entry.before } : {}),
      ...(entry.after ? { after: entry.after } : {}),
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

/**
 * For personal fields (phone, email, address, notes …) record only THAT they changed —
 * never the values — so the data can still be corrected or erased where it lives, and
 * holders of `org.audit.view` alone do not see contact details.
 */
export function redactedChanges(
  keys: readonly string[],
  before: Record<string, string | null>,
  after: Record<string, string | null>,
): { before: AuditFields; after: AuditFields } {
  const b: AuditFields = {};
  const a: AuditFields = {};
  for (const key of keys) {
    const prev = before[key] ?? null;
    const next = after[key] ?? null;
    if (prev === next) continue;
    b[key] = prev === null ? null : '(previous value)';
    a[key] = next === null ? null : '(new value)';
  }
  return { before: b, after: a };
}
