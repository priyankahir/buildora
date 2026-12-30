import { ApiError } from '@/lib/api-client';

export function errorCode(e: unknown): string | null {
  return e instanceof ApiError ? e.code : null;
}

/** The API's safe message, or a fallback for network/unknown errors. */
export function errorText(e: unknown, fallback: string): string {
  return e instanceof ApiError ? e.message : fallback;
}

/** Friendly text for finance errors; anything else uses the API's own safe message. */
export function financeErrorText(e: unknown, fallback: string): string {
  switch (errorCode(e)) {
    case 'VERSION_CONFLICT':
      return 'Someone else changed this record while you were looking at it. The latest details are now shown; check them and try again.';
    case 'CONFLICT':
      return 'This payment was already submitted with different details. Close the dialog and record it again if it is a new payment.';
    case 'FORBIDDEN':
      return errorText(e, 'You do not have permission to do this.');
    case 'INVALID_STATE':
      return errorText(e, 'This action is not possible in the record’s current state.');
    default:
      return errorText(e, fallback);
  }
}

/** The screen should reload the record (it changed meanwhile). */
export function needsRefresh(e: unknown): boolean {
  const code = errorCode(e);
  return code === 'VERSION_CONFLICT' || code === 'INVALID_STATE';
}
