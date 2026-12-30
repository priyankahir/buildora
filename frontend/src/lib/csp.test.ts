import { describe, expect, it } from 'vitest';
import { buildCsp, createNonce, storageOriginFrom } from './csp';

describe('Content-Security-Policy', () => {
  it('allows only scripts carrying the nonce (no unsafe-inline for scripts)', () => {
    const csp = buildCsp('abc123', false);
    const scriptSrc = csp.split('; ').find((d) => d.startsWith('script-src'))!;
    expect(scriptSrc).toContain("'nonce-abc123'");
    expect(scriptSrc).toContain("'strict-dynamic'");
    expect(scriptSrc).not.toContain('unsafe-inline');
    expect(scriptSrc).not.toContain('unsafe-eval');
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain('upgrade-insecure-requests');
  });

  it('only development gets eval (React debugging) and the HMR websocket', () => {
    const dev = buildCsp('n', true);
    expect(dev).toContain("'unsafe-eval'");
    expect(dev).toContain('ws:');
    expect(dev).not.toContain('upgrade-insecure-requests');
  });

  it('creates a fresh, unguessable nonce each time', () => {
    const a = createNonce();
    expect(a).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    expect(createNonce()).not.toBe(a);
  });

  it('adds only the configured storage origin, and only to img-src and connect-src', () => {
    const plain = buildCsp('n', false);
    expect(plain).toContain("img-src 'self' blob: data:;");
    expect(plain).toContain("connect-src 'self';");
    const s3 = 'https://files.s3.ap-south-1.amazonaws.com';
    const csp = buildCsp('n', false, s3);
    const directive = (name: string) => csp.split('; ').find((d) => d.startsWith(name))!;
    expect(directive('img-src')).toBe(`img-src 'self' blob: data: ${s3}`);
    expect(directive('connect-src')).toBe(`connect-src 'self' ${s3}`);
    expect(directive('script-src')).not.toContain(s3);
    expect(directive('default-src')).not.toContain(s3);
  });

  it('accepts only a bare https origin as the storage origin', () => {
    expect(storageOriginFrom('https://files.example.com')).toBe('https://files.example.com');
    expect(storageOriginFrom('https://files.example.com/')).toBe('https://files.example.com');
    expect(storageOriginFrom(undefined)).toBeNull();
    expect(storageOriginFrom('http://files.example.com')).toBeNull();
    expect(storageOriginFrom('https://*.amazonaws.com')).toBeNull();
    expect(storageOriginFrom('https://files.example.com/bucket')).toBeNull();
    expect(storageOriginFrom('*')).toBeNull();
  });
});
