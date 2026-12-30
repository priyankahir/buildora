/**
 * Machine-readable error codes returned in `error.code` (docs/API_DOCUMENTATION.md §3).
 * The frontend switches on these, never on human-readable messages.
 */
export const ErrorCode = {
  BAD_REQUEST: 'BAD_REQUEST',
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  PAYLOAD_TOO_LARGE: 'PAYLOAD_TOO_LARGE',
  RATE_LIMITED: 'RATE_LIMITED',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
  SERVICE_UNAVAILABLE: 'SERVICE_UNAVAILABLE',
  ORGANIZATION_HEADER_REQUIRED: 'ORGANIZATION_HEADER_REQUIRED',
  /** Not a member — deliberately indistinguishable from "does not exist". */
  ORGANIZATION_NOT_FOUND: 'ORGANIZATION_NOT_FOUND',
  /** Organization is suspended or closed. */
  ORGANIZATION_INACTIVE: 'ORGANIZATION_INACTIVE',
  /** Access token expired: the client should call /auth/refresh once and retry. */
  TOKEN_EXPIRED: 'TOKEN_EXPIRED',
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  EMAIL_NOT_VERIFIED: 'EMAIL_NOT_VERIFIED',
  CSRF_FAILED: 'CSRF_FAILED',
  /** Email link (verification, reset, invitation) is invalid, used or expired. */
  INVALID_OR_EXPIRED_LINK: 'INVALID_OR_EXPIRED_LINK',
  PLAN_LIMIT_REACHED: 'PLAN_LIMIT_REACHED',
  /** The organization requires two-factor authentication and this user has not set it up. */
  MFA_REQUIRED: 'MFA_REQUIRED',
  /** Wrong authenticator or recovery code. */
  INVALID_MFA_CODE: 'INVALID_MFA_CODE',
  /** The sign-in second step expired or was used up: start signing in again. */
  MFA_CHALLENGE_EXPIRED: 'MFA_CHALLENGE_EXPIRED',
  /** Someone else changed the record since you loaded it (optimistic locking). Reload. */
  VERSION_CONFLICT: 'VERSION_CONFLICT',
  /** The action is not allowed in the record's current state (e.g. editing a booked unit's price). */
  INVALID_STATE: 'INVALID_STATE',
  /** The unit is blocked, not for sale or already held / booked by someone else. */
  UNIT_NOT_AVAILABLE: 'UNIT_NOT_AVAILABLE',
  /** The temporary hold ran out before the booking was confirmed: hold the unit again. */
  HOLD_EXPIRED: 'HOLD_EXPIRED',
  /** An owner is viewing the app as another member: nothing can be changed until they stop. */
  IMPERSONATION_READ_ONLY: 'IMPERSONATION_READ_ONLY',
  /** A stock movement would take more out of a warehouse (or a project) than it holds. */
  INSUFFICIENT_STOCK: 'INSUFFICIENT_STOCK',
} as const;

export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

/** Default HTTP status for each code. Specific errors may override. */
export const errorStatus: Record<ErrorCode, number> = {
  BAD_REQUEST: 400,
  VALIDATION_FAILED: 422,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  PAYLOAD_TOO_LARGE: 413,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
  SERVICE_UNAVAILABLE: 503,
  ORGANIZATION_HEADER_REQUIRED: 400,
  ORGANIZATION_NOT_FOUND: 404,
  ORGANIZATION_INACTIVE: 403,
  TOKEN_EXPIRED: 401,
  INVALID_CREDENTIALS: 401,
  EMAIL_NOT_VERIFIED: 403,
  CSRF_FAILED: 403,
  INVALID_OR_EXPIRED_LINK: 400,
  PLAN_LIMIT_REACHED: 409,
  MFA_REQUIRED: 403,
  INVALID_MFA_CODE: 400,
  MFA_CHALLENGE_EXPIRED: 400,
  VERSION_CONFLICT: 409,
  INVALID_STATE: 422,
  UNIT_NOT_AVAILABLE: 409,
  HOLD_EXPIRED: 409,
  IMPERSONATION_READ_ONLY: 403,
  INSUFFICIENT_STOCK: 409,
};
