import type { TenantTx } from '../../database/tenant.js';

/**
 * Sequence keys are short lower-case names ("customer"; later "booking", "receipt" …).
 * They are stored in `document_sequences.key` (VARCHAR(40)).
 */
const SEQUENCE_KEY = /^[a-z][a-z0-9_.-]{0,39}$/;

/**
 * Gapless per-organization numbering (customer codes now; booking, receipt and invoice
 * numbers later).
 *
 * How it stays gapless and unique under concurrency: the upsert takes a row lock on the
 * organization's counter and keeps it until the business transaction ends. Concurrent
 * transactions queue up behind it and each receives the next number; the very first
 * allocation of a key is safe too (`ON CONFLICT` waits for a concurrent insert of the
 * same counter). A transaction that rolls back also rolls back its increment, so the
 * number is handed out again instead of leaving a hole.
 *
 * Must run INSIDE the business transaction (`withTenant`), as late as practical: the
 * counter stays locked until that transaction commits. RLS confines the counter to the
 * transaction's organization.
 */
export async function nextSequenceValue(
  tx: TenantTx,
  organizationId: string,
  key: string,
): Promise<number> {
  if (!SEQUENCE_KEY.test(key)) throw new Error(`Invalid document sequence key "${key}".`);
  const rows = await tx.$queryRaw<{ value: number | bigint }[]>`
    INSERT INTO document_sequences (organization_id, key, next_value, updated_at)
    VALUES (${organizationId}::uuid, ${key}, 2, now())
    ON CONFLICT (organization_id, key)
    DO UPDATE SET next_value = document_sequences.next_value + 1, updated_at = now()
    RETURNING next_value - 1 AS value`;
  const value = rows[0]?.value;
  if (value === undefined) throw new Error(`Sequence ${key} did not return a value`);
  return Number(value);
}

/**
 * "CUS" + 7 → "CUS-00007". Numbers wider than `width` keep all their digits
 * ("CUS-123456"), so codes never collide or get truncated.
 */
export function formatSequence(prefix: string, value: number, width = 5): string {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new RangeError(`Sequence values are positive integers (got ${value}).`);
  }
  if (!Number.isInteger(width) || width < 1 || width > 12) {
    throw new RangeError(`Sequence width must be between 1 and 12 (got ${width}).`);
  }
  return `${prefix}-${String(value).padStart(width, '0')}`;
}
