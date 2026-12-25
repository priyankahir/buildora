import type { CookieOptions, Request, Response } from 'express';
import type { AuthConfig } from '../../config/env.js';

/**
 * Cookie layout (docs/SECURITY.md §2). With Secure cookies the `__Host-` prefix is
 * used: the browser then guarantees Secure, Path=/ and no Domain attribute, so no
 * subdomain can set or read them.
 */
export interface CookieNames {
  access: string;
  refresh: string;
  csrf: string;
  /** Pending two-factor sign-in step (5 minutes). */
  mfa: string;
}

export function cookieNames(config: Pick<AuthConfig, 'cookieSecure'>): CookieNames {
  const prefix = config.cookieSecure ? '__Host-' : '';
  return {
    access: `${prefix}bld_at`,
    refresh: `${prefix}bld_rt`,
    csrf: `${prefix}bld_csrf`,
    mfa: `${prefix}bld_mfa`,
  };
}

function baseOptions(config: AuthConfig): CookieOptions {
  return { secure: config.cookieSecure, sameSite: 'lax', path: '/' };
}

export function setAuthCookies(
  res: Response,
  config: AuthConfig,
  tokens: { accessToken: string; refreshToken: string },
): void {
  const names = cookieNames(config);
  res.cookie(names.access, tokens.accessToken, {
    ...baseOptions(config),
    httpOnly: true, // never readable by JavaScript (XSS cannot steal it)
    maxAge: config.accessTokenTtlSeconds * 1000,
  });
  res.cookie(names.refresh, tokens.refreshToken, {
    ...baseOptions(config),
    httpOnly: true,
    maxAge: config.refreshTokenTtlDays * 24 * 60 * 60 * 1000,
  });
}

export function clearAuthCookies(res: Response, config: AuthConfig): void {
  const names = cookieNames(config);
  res.clearCookie(names.access, { ...baseOptions(config), httpOnly: true });
  res.clearCookie(names.refresh, { ...baseOptions(config), httpOnly: true });
}

export function readCookie(req: Request, name: string): string | undefined {
  const value: unknown = (req.cookies as Record<string, unknown> | undefined)?.[name];
  return typeof value === 'string' && value.length > 0 && value.length <= 4096 ? value : undefined;
}

export function setMfaChallengeCookie(
  res: Response,
  config: AuthConfig,
  token: string,
  maxAgeMs: number,
): void {
  res.cookie(cookieNames(config).mfa, token, {
    ...baseOptions(config),
    httpOnly: true,
    sameSite: 'strict',
    maxAge: maxAgeMs,
  });
}

export function clearMfaChallengeCookie(res: Response, config: AuthConfig): void {
  res.clearCookie(cookieNames(config).mfa, {
    ...baseOptions(config),
    httpOnly: true,
    sameSite: 'strict',
  });
}
