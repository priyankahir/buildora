import { describe, expect, it } from 'vitest';
import {
  base32Decode,
  base32Encode,
  generateTotpSecret,
  hotp,
  otpauthUri,
  timeStep,
  verifyTotp,
} from '../totp.js';

// RFC 6238 Appendix B test vectors (SHA-1, 8 digits, secret "12345678901234567890").
const RFC_SECRET = Buffer.from('12345678901234567890', 'ascii');
const RFC_VECTORS: [number, string][] = [
  [59, '94287082'],
  [1111111109, '07081804'],
  [1111111111, '14050471'],
  [1234567890, '89005924'],
  [2000000000, '69279037'],
  [20000000000, '65353130'],
];

describe('TOTP (RFC 6238)', () => {
  it.each(RFC_VECTORS)('matches the RFC vector at T=%i', (seconds, expected) => {
    expect(hotp(RFC_SECRET, timeStep(seconds * 1000), 8)).toBe(expected);
  });

  it('base32 follows RFC 4648 and round-trips', () => {
    expect(base32Encode(Buffer.from('foobar'))).toBe('MZXW6YTBOI');
    expect(base32Decode('MZXW6YTBOI').toString()).toBe('foobar');
    const secret = generateTotpSecret();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(base32Encode(base32Decode(secret))).toBe(secret);
  });

  it('accepts the current code and ±1 step of clock drift, nothing further', () => {
    const secret = generateTotpSecret();
    const now = 1_800_000_000_000;
    const step = timeStep(now);
    const code = (s: number) => hotp(base32Decode(secret), s);
    expect(verifyTotp(secret, code(step), { nowMs: now })).toBe(step);
    expect(verifyTotp(secret, code(step - 1), { nowMs: now })).toBe(step - 1);
    expect(verifyTotp(secret, code(step + 1), { nowMs: now })).toBe(step + 1);
    expect(verifyTotp(secret, code(step - 2), { nowMs: now })).toBeNull();
    expect(verifyTotp(secret, 'abcdef', { nowMs: now })).toBeNull();
  });

  it('never accepts a step at or before the last used one (replay protection)', () => {
    const secret = generateTotpSecret();
    const now = 1_800_000_000_000;
    const step = timeStep(now);
    const current = hotp(base32Decode(secret), step);
    expect(verifyTotp(secret, current, { nowMs: now, lastUsedStep: step })).toBeNull();
    expect(verifyTotp(secret, current, { nowMs: now, lastUsedStep: step - 1 })).toBe(step);
  });

  it('builds an otpauth link the authenticator apps understand', () => {
    const uri = otpauthUri('JBSWY3DPEHPK3PXP', 'asha@example.com');
    expect(uri.startsWith('otpauth://totp/Buildora%3Aasha%40example.com?')).toBe(true);
    const params = new URL(uri).searchParams;
    expect(params.get('secret')).toBe('JBSWY3DPEHPK3PXP');
    expect(params.get('issuer')).toBe('Buildora');
    expect(params.get('digits')).toBe('6');
    expect(params.get('period')).toBe('30');
  });
});
