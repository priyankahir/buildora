import { ApiError } from '@/lib/api-client';

/** The API's safe message, or a fallback for network/unknown errors. */
export function errorText(e: unknown, fallback: string): string {
  return e instanceof ApiError ? e.message : fallback;
}

export function errorCode(e: unknown): string | null {
  return e instanceof ApiError ? e.code : null;
}

/**
 * Someone else saved the record after it was loaded (optimistic locking), or created the
 * KYC record first. The screen reloads the latest data and asks the user to try again.
 */
export function isStaleWrite(e: unknown): boolean {
  const code = errorCode(e);
  return code === 'VERSION_CONFLICT' || code === 'CONFLICT';
}

/** The record cannot be changed in its current state (e.g. it was archived meanwhile). */
export function isInvalidState(e: unknown): boolean {
  return errorCode(e) === 'INVALID_STATE';
}
