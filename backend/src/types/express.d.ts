import type { SecurityEventInput } from '../modules/security-events/security-events.service.js';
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
      /** Set by resolve-organization: records a security event for this request. */
      recordSecurityEvent?: (event: SecurityEventInput) => Promise<void>;
    }
  }
}

export {};
