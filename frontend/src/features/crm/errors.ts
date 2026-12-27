import type { FieldValues, UseFormReturn } from 'react-hook-form';
import { ErrorCode } from '@buildora/shared';
import { applyServerFieldErrors } from '@/components/shared/form/use-yup-form';
import { ApiError } from '@/lib/api-client';

/** Shown when someone else saved the same record first (optimistic locking). */
export const CONFLICT_MESSAGE =
  'Someone else changed this while you were working. The latest version is now shown — check it and try again.';

export function isApiError(e: unknown, code: string): boolean {
  return e instanceof ApiError && e.code === code;
}

/** Errors that mean our copy of the record is out of date (refetch it). */
export function isStaleError(e: unknown): boolean {
  return (
    e instanceof ApiError &&
    (e.code === ErrorCode.VERSION_CONFLICT ||
      e.code === ErrorCode.NOT_FOUND ||
      e.code === ErrorCode.INVALID_STATE)
  );
}

/** A safe, human message for any failure. */
export function errorText(e: unknown, fallback: string): string {
  if (e instanceof ApiError) {
    return e.code === ErrorCode.VERSION_CONFLICT ? CONFLICT_MESSAGE : e.message;
  }
  return fallback;
}

/** 404, or 400 for an id in the address that is not an id at all (typo, cut-off link). */
export function isNotFound(e: unknown): boolean {
  return e instanceof ApiError && (e.status === 404 || e.status === 400);
}

export function isForbidden(e: unknown): boolean {
  return e instanceof ApiError && e.status === 403;
}

/**
 * Put server field errors (422 `details`, or a 409/403 that names a field) next to the
 * matching inputs and return what is left for the form-level alert (null = nothing).
 * `fieldPrefix` strips a nested prefix, e.g. "customer." for the conversion form.
 */
export function applyFormError<T extends FieldValues>(
  form: UseFormReturn<T>,
  e: unknown,
  fallback: string,
  fieldPrefix?: string,
): string | null {
  if (!(e instanceof ApiError) || e.code === ErrorCode.VERSION_CONFLICT || e.details.length === 0) {
    return errorText(e, fallback);
  }
  const details = fieldPrefix
    ? e.details.map((d) => ({
        ...d,
        field: d.field.startsWith(fieldPrefix) ? d.field.slice(fieldPrefix.length) : d.field,
      }))
    : e.details;
  const unmatched = applyServerFieldErrors(form, details);
  // A 422 message is generic ("Some fields are invalid"); others explain the refusal.
  const lead = e.status === 422 ? [] : [e.message];
  const rest = [...lead, ...unmatched];
  return rest.length > 0 ? rest.join(' ') : null;
}
