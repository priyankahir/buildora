import { describe, expect, it } from 'vitest';
import { createSecretBox } from '../secret-box.js';

const KEY = '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff';

describe('secret box (AES-256-GCM)', () => {
  it('round-trips and never stores the plaintext', () => {
    const box = createSecretBox(KEY);
    const sealed = box.encrypt('JBSWY3DPEHPK3PXP');
    expect(sealed).not.toContain('JBSWY3DPEHPK3PXP');
    expect(sealed.startsWith('v1.')).toBe(true);
    expect(box.decrypt(sealed)).toBe('JBSWY3DPEHPK3PXP');
  });

  it('uses a fresh IV each time', () => {
    const box = createSecretBox(KEY);
    expect(box.encrypt('same')).not.toBe(box.encrypt('same'));
  });

  it('rejects tampered values and the wrong key', () => {
    const box = createSecretBox(KEY);
    const sealed = box.encrypt('secret');
    const parts = sealed.split('.');
    const tampered = [...parts.slice(0, 3), Buffer.from('xxxxxx').toString('base64url')].join('.');
    expect(() => box.decrypt(tampered)).toThrow();
    expect(() => createSecretBox('ff'.repeat(32)).decrypt(sealed)).toThrow();
  });

  it('refuses keys that are not 32 bytes', () => {
    expect(() => createSecretBox('abcd')).toThrow(/32 bytes/);
  });
});
