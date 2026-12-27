import { ApiError } from '@/lib/api-client';

export function errorCode(e: unknown): string | null {
  return e instanceof ApiError ? e.code : null;
}

/** The API's safe message, or a fallback for network/unknown errors. */
export function errorText(e: unknown, fallback: string): string {
  return e instanceof ApiError ? e.message : fallback;
}

/**
 * Friendly text for the booking-specific error codes; anything else uses the API's
 * own (already safe) message.
 */
export function bookingErrorText(e: unknown, fallback: string): string {
  switch (errorCode(e)) {
    case 'UNIT_NOT_AVAILABLE':
      return 'This unit is no longer available: someone else has put it on hold or booked it, or it is not for sale. Refresh to see its current status.';
    case 'HOLD_EXPIRED':
      return 'The hold on this unit ran out before the booking was confirmed. Put the unit on hold again to continue.';
    case 'VERSION_CONFLICT':
      return 'Someone else changed this booking while you were looking at it. The latest details are now shown; check them and try again.';
    case 'INVALID_STATE':
      return errorText(e, 'This action is not possible in the booking’s current state.');
    default:
      return errorText(e, fallback);
  }
}

/** The screen should reload the booking (it changed meanwhile). */
export function needsRefresh(e: unknown): boolean {
  const code = errorCode(e);
  return code === 'VERSION_CONFLICT' || code === 'INVALID_STATE' || code === 'HOLD_EXPIRED';
}
