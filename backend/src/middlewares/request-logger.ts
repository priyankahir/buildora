import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { pinoHttp } from 'pino-http';
import type { Logger } from '../shared/logger.js';

/** Accept a caller-supplied request id only if it is short and harmless. */
const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]{8,64}$/;

export function resolveRequestId(req: IncomingMessage, res: ServerResponse): string {
  const incoming = req.headers['x-request-id'];
  const id =
    typeof incoming === 'string' && SAFE_REQUEST_ID.test(incoming) ? incoming : randomUUID();
  res.setHeader('X-Request-Id', id);
  return id;
}

/**
 * Remove secrets that travel in URLs before they are logged: the invitation token is
 * part of the path (/invitations/{token}), and `token=` query values are masked too.
 * Personal data typed into searches and duplicate checks (`phone`, `email`, `q`) is
 * masked as well: access logs are kept longer and read more widely than the database.
 */
export function redactUrl(url: unknown): unknown {
  if (typeof url !== 'string') return url;
  return url
    .replace(/(\/v1\/invitations\/)[A-Za-z0-9_-]{16,}/g, '$1[REDACTED]')
    .replace(/([?&](?:token|code|phone|email|q)=)[^&#]*/gi, '$1[REDACTED]');
}

/**
 * Structured access log + request id (`req.id`) for correlation across logs,
 * error responses and (later) audit records.
 */
export function requestLogger(logger: Logger) {
  return pinoHttp({
    logger,
    genReqId: resolveRequestId,
    customLogLevel: (_req, res, err) => {
      if (err || res.statusCode >= 500) return 'error';
      if (res.statusCode >= 400) return 'warn';
      return 'info';
    },
    // Health probes are frequent and uninteresting when they succeed.
    autoLogging: { ignore: (req) => req.url?.startsWith('/api/v1/health/live') ?? false },
    serializers: {
      req: (req: { id: unknown; method: unknown; url: unknown }) => ({
        id: req.id,
        method: req.method,
        url: redactUrl(req.url),
      }),
    },
  });
}
