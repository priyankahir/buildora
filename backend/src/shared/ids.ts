import { randomBytes } from 'node:crypto';
import { UUID_PATTERN } from '@buildora/shared';

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

/**
 * UUID version 7 (RFC 9562): 48-bit millisecond timestamp + random bits.
 * Time-ordered, so ids double as a stable keyset-pagination cursor and keep
 * B-tree indexes compact. Used when the id must be known before the INSERT
 * (e.g. to set the tenant context for a new organization).
 */
export function uuidv7(now: number = Date.now()): string {
  const bytes = randomBytes(16);
  let ts = now;
  for (let i = 5; i >= 0; i--) {
    bytes[i] = ts % 256;
    ts = Math.floor(ts / 256);
  }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x70; // version 7
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80; // RFC 4122 variant
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
