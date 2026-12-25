import { describe, expect, it } from 'vitest';
import { isUuid, uuidv7 } from '../ids.js';

describe('uuidv7', () => {
  it('produces RFC 9562 version-7 UUIDs', () => {
    const id = uuidv7();
    expect(isUuid(id)).toBe(true);
    expect(id[14]).toBe('7'); // version nibble
    expect(['8', '9', 'a', 'b']).toContain(id[19]); // variant
  });

  it('encodes the timestamp so ids sort by creation time', () => {
    const earlier = uuidv7(1_700_000_000_000);
    const later = uuidv7(1_700_000_000_001);
    expect(earlier < later).toBe(true);
    expect(earlier.replaceAll('-', '').slice(0, 12)).toBe(
      (1_700_000_000_000).toString(16).padStart(12, '0'),
    );
  });

  it('is unique across many calls in the same millisecond', () => {
    const ids = new Set(Array.from({ length: 5_000 }, () => uuidv7(1_700_000_000_000)));
    expect(ids.size).toBe(5_000);
  });
});

describe('isUuid', () => {
  it.each(['', 'not-a-uuid', '123', "1' OR '1'='1", undefined, null, 42])('rejects %j', (value) => {
    expect(isUuid(value)).toBe(false);
  });

  it('accepts canonical UUIDs', () => {
    expect(isUuid('0193f5a8-3c1e-7a9b-8c2d-1234567890ab')).toBe(true);
  });
});
