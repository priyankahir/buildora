import type { Request, RequestHandler } from 'express';
import { ErrorCode } from '@buildora/shared';
import { AppError } from '../shared/errors/app-error.js';
import type { AuthenticatedUser, TenantContext } from '../types/context.js';

/**
 * Resolves the caller from the request, or returns null.
 * Phase 4 provides the real implementation (session cookie + access token).
 */
export type Authenticator = (req: Request) => Promise<AuthenticatedUser | null>;

/** Until sign-in exists (Phase 4), nobody is authenticated in a running server. */
export const signInUnavailable: Authenticator = () => Promise.resolve(null);

export function authenticate(authenticator: Authenticator): RequestHandler {
  return async (req, _res, next) => {
    const user = await authenticator(req);
    if (!user) throw new AppError(ErrorCode.UNAUTHENTICATED, 'Please sign in to continue.');
    req.auth = user;
    next();
  };
}

/** Accessors for handlers mounted behind the corresponding middleware. */
export function getAuth(req: Request): AuthenticatedUser {
  if (!req.auth) throw new Error('Route is missing the authenticate middleware.');
  return req.auth;
}

export function getTenant(req: Request): TenantContext {
  if (!req.tenant) throw new Error('Route is missing the resolveOrganization middleware.');
  return req.tenant;
}
