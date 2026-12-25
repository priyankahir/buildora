import { ErrorCode, errorStatus, type ApiFieldError } from '@buildora/shared';

interface AppErrorOptions {
  status?: number;
  details?: ApiFieldError[];
  cause?: unknown;
}

/**
 * Base class for every error the API deliberately returns to clients.
 * Its `message` is safe to show to users; anything else becomes a generic 500.
 */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details: ApiFieldError[] | undefined;

  constructor(code: ErrorCode, message: string, options: AppErrorOptions = {}) {
    super(message, { cause: options.cause });
    this.name = 'AppError';
    this.code = code;
    this.status = options.status ?? errorStatus[code];
    this.details = options.details;
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'The requested resource was not found.') {
    super(ErrorCode.NOT_FOUND, message);
    this.name = 'NotFoundError';
  }
}

export class ServiceUnavailableError extends AppError {
  constructor(message = 'The service is temporarily unavailable.', cause?: unknown) {
    super(ErrorCode.SERVICE_UNAVAILABLE, message, { cause });
    this.name = 'ServiceUnavailableError';
  }
}
