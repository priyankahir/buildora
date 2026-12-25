import { describe, expect, it } from 'vitest';
import { ErrorCode, errorStatus } from './error-codes.js';

describe('error codes', () => {
  it('maps every code to an HTTP status in the 4xx/5xx range', () => {
    for (const code of Object.values(ErrorCode)) {
      const status = errorStatus[code];
      expect(status, code).toBeGreaterThanOrEqual(400);
      expect(status, code).toBeLessThan(600);
    }
  });
});
