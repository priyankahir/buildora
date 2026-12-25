import type { AuthenticatedUser, TenantContext } from './context.js';

declare global {
  namespace Express {
    interface Request {
      /** Input that passed Yup validation (see middlewares/validate.ts). */
      valid?: { params?: unknown; query?: unknown; body?: unknown };
      /** Set by middlewares/authenticate. */
      auth?: AuthenticatedUser;
      /** Set by middlewares/resolve-organization after membership verification. */
      tenant?: TenantContext;
    }
  }
}

export {};
