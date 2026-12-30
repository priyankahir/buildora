import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';
import { isUuid } from '../../../shared/ids.js';
import { STORAGE_KEY_PATTERN } from './file-storage.js';

/**
 * Short-lived download tokens for the LOCAL storage driver (the S3 driver uses presigned
 * URLs instead). A token is `base64url(payload).base64url(HMAC-SHA256(payload))`; the key is
 * derived from JWT_ACCESS_SECRET with HKDF and a fixed purpose label, so it never equals the
 * token-signing key itself and no new secret is needed.
 */
export interface FileToken {
  /** Organization id. */
  o: string;
  /** User id of the member the link was issued to. */
  u: string;
  /** Document id. */
  d: string;
  /** Storage key. */
  k: string;
  /** Expiry (Unix seconds). */
  e: number;
}

const INFO = 'buildora:file-urls:v1';

export interface FileUrlSigner {
  sign(token: FileToken): string;
  /** The token's payload, or null when it is malformed, tampered with or expired. */
  verify(token: string, now?: number): FileToken | null;
}

export function createFileUrlSigner(secret: string): FileUrlSigner {
  const key = Buffer.from(hkdfSync('sha256', secret, Buffer.alloc(0), INFO, 32));
  const mac = (payload: string) => createHmac('sha256', key).update(payload).digest();
  return {
    sign(token) {
      const payload = Buffer.from(JSON.stringify(token)).toString('base64url');
      return `${payload}.${mac(payload).toString('base64url')}`;
    },
    verify(token, now = Date.now()) {
      if (token.length > 1024) return null;
      const [payload, signature, ...rest] = token.split('.');
      if (!payload || !signature || rest.length > 0) return null;
      const expected = mac(payload);
      const given = Buffer.from(signature, 'base64url');
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
      let parsed: unknown;
      try {
        parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
      } catch {
        return null;
      }
      const t = parsed as Partial<FileToken>;
      if (
        !isUuid(t.o) ||
        !isUuid(t.u) ||
        !isUuid(t.d) ||
        typeof t.k !== 'string' ||
        !STORAGE_KEY_PATTERN.test(t.k) ||
        typeof t.e !== 'number' ||
        t.e * 1000 <= now
      ) {
        return null;
      }
      return { o: t.o, u: t.u, d: t.d, k: t.k, e: t.e };
    },
  };
}
