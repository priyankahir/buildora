import type { ApiErrorResponse, ApiFieldError } from '@buildora/shared';

/**
 * The single way the browser talks to the API (same origin: /api/v1/*).
 *
 * - Auth is in HttpOnly cookies; this code never sees or stores tokens.
 * - Unsafe requests carry the CSRF header (double-submit cookie, docs/SECURITY.md §4).
 * - Tenant requests carry X-Organization-Id (the API verifies membership every time).
 * - An expired access token triggers ONE refresh, then the request is retried.
 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: ApiFieldError[] = [],
    readonly requestId?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  get isUnauthenticated(): boolean {
    return this.status === 401;
  }
}

const BASE = '/api/v1';
const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function readCsrfCookie(): string | null {
  if (typeof document === 'undefined') return null;
  const match = /(?:^|;\s*)(?:__Host-)?bld_csrf=([^;]+)/.exec(document.cookie);
  return match?.[1] ? decodeURIComponent(match[1]) : null;
}

let csrfRequest: Promise<string> | null = null;
async function ensureCsrfToken(): Promise<string> {
  const existing = readCsrfCookie();
  if (existing) return existing;
  csrfRequest ??= fetch(`${BASE}/auth/csrf`, { credentials: 'same-origin' })
    .then(async (res) => ((await res.json()) as { data: { csrfToken: string } }).data.csrfToken)
    .finally(() => {
      csrfRequest = null;
    });
  return csrfRequest;
}

/** One refresh at a time per tab: concurrent 401s wait for the same refresh. */
let refreshRequest: Promise<boolean> | null = null;
function refreshSession(): Promise<boolean> {
  refreshRequest ??= (async () => {
    try {
      const res = await fetch(`${BASE}/auth/refresh`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'X-CSRF-Token': await ensureCsrfToken() },
      });
      return res.ok;
    } catch {
      return false;
    } finally {
      refreshRequest = null;
    }
  })();
  return refreshRequest;
}

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  organizationId?: string | undefined;
  signal?: AbortSignal | undefined;
  query?: Record<string, string | number | undefined>;
  /** Extra request headers (e.g. Idempotency-Key). Never credentials: cookies carry those. */
  headers?: Record<string, string> | undefined;
}

async function toApiError(res: Response): Promise<ApiError> {
  try {
    const body = (await res.json()) as ApiErrorResponse;
    return new ApiError(
      res.status,
      String(body.error.code),
      body.error.message,
      body.error.details ?? [],
      body.error.requestId,
    );
  } catch {
    return new ApiError(res.status, 'INTERNAL_ERROR', 'Something went wrong. Please try again.');
  }
}

/** Internal: one request. `raw` sends bytes with their own Content-Type instead of JSON. */
interface SendOptions extends ApiRequestOptions {
  accept?: string;
  raw?: { data: Blob; contentType: string };
}

/**
 * Sends one request with cookies, CSRF (unsafe methods) and the organization header,
 * refreshing the session (TOKEN_EXPIRED) or the CSRF cookie (CSRF_FAILED) ONCE and
 * retrying. Error responses become ApiError (JSON envelope parsed whatever was expected).
 */
async function send(path: string, options: SendOptions, retried = false): Promise<Response> {
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = {
    ...options.headers,
    Accept: options.accept ?? 'application/json',
  };
  let body: BodyInit | null = null;
  if (options.raw) {
    headers['Content-Type'] = options.raw.contentType;
    body = options.raw.data;
  } else if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.body);
  }
  if (UNSAFE.has(method)) headers['X-CSRF-Token'] = await ensureCsrfToken();
  if (options.organizationId) headers['X-Organization-Id'] = options.organizationId;

  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined && value !== '') params.set(key, String(value));
  }
  const url = `${BASE}${path}${params.size > 0 ? `?${params.toString()}` : ''}`;

  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers,
      credentials: 'same-origin',
      body,
      signal: options.signal ?? null,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError(
      0,
      'NETWORK_ERROR',
      'Cannot reach Buildora. Check your connection and try again.',
    );
  }

  if (res.status === 401 && !retried) {
    const error = await toApiError(res);
    if (error.code === 'TOKEN_EXPIRED' && (await refreshSession())) {
      return send(path, options, true);
    }
    throw error;
  }
  if (res.status === 403 && !retried) {
    const error = await toApiError(res);
    // A missing/rotated CSRF cookie: fetch a fresh one and retry once.
    if (error.code === 'CSRF_FAILED') {
      document.cookie = 'bld_csrf=; Max-Age=0; path=/';
      return send(path, options, true);
    }
    throw error;
  }
  if (!res.ok) throw await toApiError(res);
  return res;
}

export async function apiRequest<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const res = await send(path, options);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/** Most endpoints wrap results in { data }. */
export async function apiData<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  return (await apiRequest<{ data: T }>(path, options)).data;
}

/**
 * The file name in a Content-Disposition header. RFC 5987 `filename*=UTF-8''…` wins over a
 * plain `filename="…"`; any directory part is dropped (the name is only a suggestion).
 */
export function filenameFromDisposition(header: string | null): string | null {
  if (!header) return null;
  let name: string | null = null;
  const extended = /filename\*\s*=\s*([^']*)'[^']*'([^;]+)/i.exec(header);
  if (extended?.[2]) {
    try {
      name = decodeURIComponent(extended[2].trim().replace(/^"(.*)"$/, '$1'));
    } catch {
      name = null;
    }
  }
  if (!name) {
    const plain = /filename\s*=\s*(?:"((?:\\.|[^"\\])*)"|([^;]+))/i.exec(header);
    if (plain) name = plain[1] !== undefined ? plain[1].replace(/\\(.)/g, '$1') : plain[2]!.trim();
  }
  const base = name?.split(/[\\/]/).pop()?.trim();
  return base ? base : null;
}

export interface ApiBlobResult {
  blob: Blob;
  /** From Content-Disposition; null when the server named none. */
  filename: string | null;
}

/**
 * A request answered with a file (e.g. a PDF). Same cookies, CSRF, organization header and
 * single retry as apiRequest; a JSON error body still becomes an ApiError.
 */
export async function apiBlob(
  path: string,
  options: ApiRequestOptions & { accept?: string } = {},
): Promise<ApiBlobResult> {
  const res = await send(path, { accept: '*/*', ...options });
  return {
    blob: await res.blob(),
    filename: filenameFromDisposition(res.headers.get('Content-Disposition')),
  };
}

/**
 * Sends raw bytes (a File/Blob) with an explicit Content-Type — the local upload driver's
 * `PUT /api/v1/organization/documents/{id}/content`. `path` may be an absolute API path
 * (`/api/v1/…`); anything else is refused, so cookies and CSRF never go outside the API.
 */
export async function apiSendBlob(
  path: string,
  data: Blob,
  options: {
    method?: 'PUT' | 'POST';
    contentType: string;
    organizationId?: string | undefined;
    signal?: AbortSignal | undefined;
  },
): Promise<void> {
  const relative = path.startsWith(`${BASE}/`) ? path.slice(BASE.length) : path;
  if (!relative.startsWith('/') || relative.startsWith('//') || relative.startsWith('/api/')) {
    throw new ApiError(0, 'INVALID_URL', 'The upload address is not valid.');
  }
  await send(relative, {
    method: options.method ?? 'PUT',
    raw: { data, contentType: options.contentType },
    organizationId: options.organizationId,
    signal: options.signal,
  });
}
