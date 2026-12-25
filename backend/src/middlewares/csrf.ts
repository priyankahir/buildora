import type { RequestHandler } from 'express';
import { ErrorCode } from '@buildora/shared';
import type { AppConfig } from '../config/env.js';
import { cookieNames, readCookie } from '../modules/auth/cookies.js';
import { randomToken, safeEqual } from '../modules/auth/tokens.js';
import { AppError } from '../shared/errors/app-error.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
export const CSRF_HEADER = 'x-csrf-token';

/**
 * Cross-site request forgery protection (docs/SECURITY.md §4), on top of
 * SameSite=Lax cookies:
 *  1. Double-submit token: a readable `bld_csrf` cookie must be echoed in the
 *     X-CSRF-Token header. Other sites can neither read our cookie nor set the header.
 *  2. Origin check: if the browser sends an Origin, it must be the app's origin.
 * The cookie is issued on any request that lacks it (e.g. GET /api/v1/auth/csrf).
 */
export function csrfProtection(config: Pick<AppConfig, 'appOrigin' | 'auth'>): RequestHandler {
  const name = cookieNames(config.auth).csrf;
  return (req, res, next) => {
    const existing = readCookie(req, name);
    if (!existing) {
      const token = randomToken(24);
      res.cookie(name, token, {
        secure: config.auth.cookieSecure,
        sameSite: 'lax',
        path: '/',
        httpOnly: false,
      });
      res.locals['csrfToken'] = token;
    } else {
      res.locals['csrfToken'] = existing;
    }

    if (SAFE_METHODS.has(req.method)) {
      next();
      return;
    }

    const origin = req.get('origin');
    if (origin && origin !== config.appOrigin) {
      throw new AppError(ErrorCode.CSRF_FAILED, 'This request was blocked for your security.');
    }
    const header = req.get(CSRF_HEADER);
    if (!existing || !header || !safeEqual(header, existing)) {
      throw new AppError(
        ErrorCode.CSRF_FAILED,
        'This request was blocked for your security. Please reload the page.',
      );
    }
    next();
  };
}
