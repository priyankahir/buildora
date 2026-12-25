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
};
