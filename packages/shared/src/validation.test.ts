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
});
