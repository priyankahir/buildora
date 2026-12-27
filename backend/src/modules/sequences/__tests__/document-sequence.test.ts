import { describe, expect, it } from 'vitest';
import type { TenantTx } from '../../../database/tenant.js';
import { uuidv7 } from '../../../shared/ids.js';
import { formatSequence, nextSequenceValue } from '../document-sequence.js';

describe('formatSequence', () => {
  it('pads to five digits by default', () => {
    expect(formatSequence('CUS', 1)).toBe('CUS-00001');
    expect(formatSequence('CUS', 42)).toBe('CUS-00042');
    expect(formatSequence('CUS', 99_999)).toBe('CUS-99999');
  });

  it('keeps every digit of numbers wider than the padding (never truncates or collides)', () => {
    expect(formatSequence('CUS', 100_000)).toBe('CUS-100000');
    expect(formatSequence('CUS', 1_234_567)).toBe('CUS-1234567');
  });

  it('honours a custom width', () => {
    expect(formatSequence('BK', 7, 3)).toBe('BK-007');
    expect(formatSequence('RCPT', 7, 1)).toBe('RCPT-7');
    expect(formatSequence('INV', 12, 8)).toBe('INV-00000012');
  });

  it('refuses values that cannot be sequence numbers', () => {
    for (const value of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53]) {
      expect(() => formatSequence('CUS', value)).toThrow(RangeError);
    }
    for (const width of [0, 13, 2.5]) {
      expect(() => formatSequence('CUS', 1, width)).toThrow(RangeError);
    }
  });
});

describe('nextSequenceValue key guard', () => {
  // A transaction stand-in that fails the test if a query is ever sent.
  const tx = {
    $queryRaw: () => {
      throw new Error('must not reach the database');
    },
  } as unknown as TenantTx;

  it.each(['', 'Customer', 'customer key', "customer'; --", '1customer', 'a'.repeat(41)])(
    'rejects the key %j before touching the database',
    async (key) => {
      await expect(nextSequenceValue(tx, uuidv7(), key)).rejects.toThrow(
        /Invalid document sequence key/,
      );
    },
  );
});
