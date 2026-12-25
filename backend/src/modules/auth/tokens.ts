import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { errors as joseErrors, jwtVerify, SignJWT } from 'jose';
import type { AuthConfig } from '../../config/env.js';

/** 256-bit random token, URL-safe (email links, refresh tokens, CSRF). */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

/** Tokens are stored only as SHA-256 hashes: a database leak does not leak usable tokens. */
export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/** Constant-time string comparison (avoids timing side channels). */
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

const ISSUER = 'buildora-api';
const AUDIENCE = 'buildora-web';

export interface AccessClaims {
  userId: string;
  sessionId: string;
}

/**
 * Short-lived access token (HS256). It carries IDENTITY ONLY (user + session) —
 * no roles, no organization — so permission changes apply immediately and a token
 * cannot be crafted to claim authority (docs/SECURITY.md §2).
 */
export async function signAccessToken(claims: AccessClaims, config: AuthConfig): Promise<string> {
  return new SignJWT({ sid: claims.sessionId })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(claims.userId)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${config.accessTokenTtlSeconds}s`)
    .setJti(randomToken(12))
    .sign(new TextEncoder().encode(config.jwtAccessSecret));
}

export type AccessTokenResult =
  { ok: true; claims: AccessClaims } | { ok: false; reason: 'expired' | 'invalid' };

export async function verifyAccessToken(
  token: string,
  config: AuthConfig,
): Promise<AccessTokenResult> {
  try {
    const { payload } = await jwtVerify(token, new TextEncoder().encode(config.jwtAccessSecret), {
      issuer: ISSUER,
      audience: AUDIENCE,
      algorithms: ['HS256'], // never accept "none" or another algorithm
    });
    if (typeof payload.sub !== 'string' || typeof payload['sid'] !== 'string') {
      return { ok: false, reason: 'invalid' };
    }
    return { ok: true, claims: { userId: payload.sub, sessionId: payload['sid'] } };
  } catch (error) {
    if (error instanceof joseErrors.JWTExpired) return { ok: false, reason: 'expired' };
    return { ok: false, reason: 'invalid' };
  }
}
