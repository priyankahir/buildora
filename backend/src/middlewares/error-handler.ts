import type { ErrorRequestHandler } from 'express';
import { ValidationError } from 'yup';
import { ErrorCode, type ApiErrorResponse, type ApiFieldError } from '@buildora/shared';
import { isForeignKeyViolation, isRecordNotFound, isUniqueViolation } from '../database/errors.js';
import { AppError } from '../shared/errors/app-error.js';
import type { Logger } from '../shared/logger.js';

interface NormalisedError {
  status: number;
  body: ApiErrorResponse['error'];
  /** Unexpected errors are logged with full detail; expected ones are not. */
  unexpected: boolean;
}

/** Errors raised by Express's body parser carry a `type` and an HTTP `status`. */
function isBodyParserError(err: unknown): err is { type: string; status: number } {
  return (
    typeof err === 'object' &&
    err !== null &&
    typeof (err as { type?: unknown }).type === 'string' &&
    typeof (err as { status?: unknown }).status === 'number'
  );
}

export function normaliseError(err: unknown): NormalisedError {
  if (err instanceof AppError) {
    return {
      status: err.status,
      body: {
        code: err.code,
        message: err.message,
        ...(err.details ? { details: err.details } : {}),
      },
      unexpected: err.status >= 500,
    };
  }

  if (err instanceof ValidationError) {
    const issues = err.inner.length > 0 ? err.inner : [err];
    // Yup's type-error messages print the submitted value ("… but the final value was: …"),
    // which could echo personal data (PAN, Aadhaar, phone) back. Never return those.
    const details: ApiFieldError[] = issues.map((issue) => ({
      field: issue.path ?? '',
      message:
        issue.type === 'typeError'
          ? issue.path
            ? 'Invalid value'
            : 'Invalid request'
          : issue.message,
    }));
    return {
      status: 422,
      body: { code: ErrorCode.VALIDATION_FAILED, message: 'Some fields are invalid.', details },
      unexpected: false,
    };
  }

  if (isBodyParserError(err)) {
    if (err.type === 'entity.too.large') {
      return {
        status: 413,
        body: { code: ErrorCode.PAYLOAD_TOO_LARGE, message: 'The request body is too large.' },
        unexpected: false,
      };
    }
    if (err.status >= 400 && err.status < 500) {
      return {
        status: 400,
        body: { code: ErrorCode.BAD_REQUEST, message: 'The request body could not be read.' },
        unexpected: false,
      };
    }
  }

  // Database constraint errors that escaped a service: safe, generic messages only
  // (never table, column or constraint names).
  if (isUniqueViolation(err)) {
    return {
      status: 409,
      body: { code: ErrorCode.CONFLICT, message: 'This conflicts with an existing record.' },
      unexpected: false,
    };
  }
  if (isForeignKeyViolation(err)) {
    // Includes references to records of another organization (composite FKs).
    return {
      status: 409,
      body: { code: ErrorCode.CONFLICT, message: 'A referenced record does not exist.' },
      unexpected: false,
    };
  }
  if (isRecordNotFound(err)) {
    return {
      status: 404,
      body: { code: ErrorCode.NOT_FOUND, message: 'The requested resource was not found.' },
      unexpected: false,
    };
  }

  // Anything else is a bug or an infrastructure failure: never leak its details.
  return {
    status: 500,
    body: { code: ErrorCode.INTERNAL_ERROR, message: 'Something went wrong. Please try again.' },
    unexpected: true,
  };
}

/**
 * Central error handler: every error leaves the API in the same envelope
 * (docs/API_DOCUMENTATION.md §3), with the request id for support, and without
 * stack traces, SQL or internal messages.
 */
export function errorHandler(logger: Logger): ErrorRequestHandler {
  return (err: unknown, req, res, next) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    const { status, body, unexpected } = normaliseError(err);
    const requestId = typeof req.id === 'string' ? req.id : undefined;

    if (unexpected) {
      // req.log exists when the request logger ran; fall back to the app logger otherwise.
      const log = (req as { log?: Logger }).log ?? logger;
      log.error({ err, requestId }, 'Unhandled error');
    }

    const response: ApiErrorResponse = { error: { ...body, ...(requestId ? { requestId } : {}) } };
    res.status(status).json(response);
  };
}
