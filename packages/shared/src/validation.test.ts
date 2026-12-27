import { describe, expect, it } from 'vitest';
import { uuidString } from './validation.js';

describe('uuidString', () => {
  it('accepts UUIDv7 (which Yup’s built-in .uuid() rejects) and v4', async () => {
    await expect(
      uuidString().validate('0193f5a8-3c1e-7a9b-8c2d-1234567890ab'),
    ).resolves.toBeTruthy();
    await expect(
      uuidString().validate('0193f5a8-3c1e-4a9b-8c2d-1234567890ab'),
    ).resolves.toBeTruthy();
  });

  it.each(['not-an-id', '0193f5a8-3c1e-9a9b-8c2d-1234567890ab', "1' OR '1'='1"])(
    'rejects %j',
    async (v) => {
      await expect(uuidString().validate(v)).rejects.toThrow();
    },
  );

  it('treats an empty string as "not given", never as an id', async () => {
    expect(uuidString().optional().validateSync('')).toBeUndefined();
    expect(uuidString().optional().validateSync('  ')).toBeUndefined();
    await expect(uuidString().required().validate('')).rejects.toThrow();
    // `{ memberId: "" }` must not mean "unassign" (only null does).
    await expect(uuidString().nullable().defined().validate('')).rejects.toThrow();
    expect(uuidString().nullable().defined().validateSync(null)).toBeNull();
  });
});

describe('decimal strings', () => {
  it('accepts plain amounts and normalises numbers and thousands separators', async () => {
    const { moneyString, areaString, percentString } = await import('./validation.js');
    expect(moneyString().validateSync('4500000')).toBe('4500000');
    expect(moneyString().validateSync('4,500,000.50')).toBe('4500000.50');
    expect(moneyString().validateSync(1250.5)).toBe('1250.5');
    expect(moneyString().isValidSync('12.345')).toBe(false);
    expect(moneyString().isValidSync('-5')).toBe(false);
    expect(moneyString().isValidSync('abc')).toBe(false);
    expect(areaString().validateSync('1050.125')).toBe('1050.125');
    expect(percentString().isValidSync('18')).toBe(true);
    expect(percentString().isValidSync('101')).toBe(false);
  });
});
