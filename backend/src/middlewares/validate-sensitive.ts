import type { RequestHandler } from 'express';
import * as yup from 'yup';
import { ErrorCode, type ApiFieldError } from '@buildora/shared';
import { AppError } from '../shared/errors/app-error.js';
import { validate, type RequestSchemas } from './validate.js';

const invalid = (details: ApiFieldError[]) =>
  new AppError(ErrorCode.VALIDATION_FAILED, 'Some fields are invalid.', { details });

/**
 * validate() for requests that carry identity or bank numbers (KYC, vendor bank
 * accounts), with the same 422 envelope but hardened:
 * - a field sent as an array or object is refused up front: Yup's `trim()` would throw
 *   on it and its type error would print the value;
 * - 422 details never contain a submitted value: the fields named in `safeMessages`
 *   always answer with that fixed message, and type errors with a generic one (Yup's
 *   default type error prints "… but the final value was: […]").
 */
export function validateSensitive(
  schemas: RequestSchemas,
  safeMessages: Record<string, string>,
): RequestHandler {
  const check = validate(schemas);
  const bodyFields = Object.keys(schemas.body?.fields ?? {});

  function safeIssue(issue: yup.ValidationError): ApiFieldError {
    const field = issue.path ?? '';
    const fixed = safeMessages[field];
    if (fixed) return { field, message: fixed };
    if (issue.type === 'typeError') {
      return { field, message: field ? 'Invalid value' : 'Invalid request body' };
    }
    return { field, message: issue.message };
  }

  return async (req, res, next) => {
    const body: unknown = req.body;
    if (body !== undefined) {
      if (typeof body !== 'object' || body === null || Array.isArray(body)) {
        throw invalid([{ field: '', message: 'Invalid request body' }]);
      }
      const nested = bodyFields.filter((field) => {
        const value: unknown = (body as Record<string, unknown>)[field];
        return typeof value === 'object' && value !== null;
      });
      if (nested.length > 0) {
        throw invalid(
          nested.map((field) => ({ field, message: safeMessages[field] ?? 'Invalid value' })),
        );
      }
    }
    try {
      await check(req, res, next);
    } catch (err) {
      if (!(err instanceof yup.ValidationError)) throw err;
      throw invalid((err.inner.length > 0 ? err.inner : [err]).map(safeIssue));
    }
  };
}
