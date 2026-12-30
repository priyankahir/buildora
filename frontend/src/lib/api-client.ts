import axios, {
  AxiosHeaders,
  type AxiosError,
  type AxiosRequestConfig,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from 'axios';
import type { ApiErrorResponse, ApiFieldError } from '@buildora/shared';

/**
 * The single way the browser talks to the API (same origin: /api/v1/*), built on one Axios
 * instance.
 *
 * - Auth is in HttpOnly cookies; this code never sees or stores tokens.
 * - Unsafe requests carry the CSRF header (double-submit cookie, docs/SECURITY.md §4): added by
 *   the request interceptor.
 * - Tenant requests carry X-Organization-Id (the API verifies membership every time).
 * - An expired access token triggers ONE refresh, then the request is retried (response
 *   interceptor); a rotated CSRF cookie is fetched again and the request retried once.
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

/** Per-request flags of this client (Axios passes unknown config keys through untouched). */
interface ClientConfig extends AxiosRequestConfig {
  /** Already retried once (or an internal call that must never be retried). */
  _retried?: boolean;
}

/**
 * Axios with its fetch adapter: same-origin `fetch(url, init)` exactly as the browser default,
 * so cookies are sent to our own origin only (credentials "same-origin") and never elsewhere.
 * `Request: null` keeps Axios from wrapping the call in a Request object; `fetch` states the
 * credentials mode explicitly (and looks up the global fetch on every call).
 */
const sameOriginFetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> =>
  fetch(input, { ...init, credentials: 'same-origin' });

const http = axios.create({
  adapter: 'fetch',
  env: { Request: null as unknown as typeof Request, fetch: sameOriginFetch },
  // Axios's own XSRF handling is off: this client adds the CSRF header itself.
  withXSRFToken: false,
  xsrfCookieName: '',
});

function readCsrfCookie(): string | null {
  if (typeof document === 'undefined') return null;
  const match = /(?:^|;\s*)(?:__Host-)?bld_csrf=([^;]+)/.exec(document.cookie);
  return match?.[1] ? decodeURIComponent(match[1]) : null;
}

let csrfRequest: Promise<string> | null = null;
async function ensureCsrfToken(): Promise<string> {
  const existing = readCsrfCookie();
  if (existing) return existing;
  csrfRequest ??= http
    .get<{ data: { csrfToken: string } }>(`${BASE}/auth/csrf`, { _retried: true } as ClientConfig)
    .then((res) => res.data.data.csrfToken)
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
      await http.post(`${BASE}/auth/refresh`, undefined, { _retried: true } as ClientConfig);
      return true;
    } catch {
      return false;
    } finally {
      refreshRequest = null;
    }
  })();
  return refreshRequest;
}

// Request interceptor: CSRF on unsafe methods (fresh on every attempt, so a retry after
// CSRF_FAILED carries the new token).
http.interceptors.request.use(async (config: InternalAxiosRequestConfig) => {
  const method = (config.method ?? 'get').toUpperCase();
  if (UNSAFE.has(method)) config.headers.set('X-CSRF-Token', await ensureCsrfToken());
  return config;
});

/** The JSON error envelope of a failed response, whatever body type was expected. */
async function toApiError(response: AxiosResponse): Promise<ApiError> {
  try {
    let body: unknown = response.data;
    if (typeof Blob !== 'undefined' && body instanceof Blob) body = JSON.parse(await body.text());
    else if (typeof body === 'string') body = JSON.parse(body);
    const { error } = body as ApiErrorResponse;
    return new ApiError(
      response.status,
      String(error.code),
      error.message,
      error.details ?? [],
      error.requestId,
    );
  } catch {
    return new ApiError(
      response.status,
      'INTERNAL_ERROR',
      'Something went wrong. Please try again.',
    );
  }
}

// Response interceptor: every failure becomes an ApiError (or the caller's AbortError), after at
// most ONE refresh-and-retry (TOKEN_EXPIRED) or CSRF-refetch-and-retry (CSRF_FAILED).
http.interceptors.response.use(undefined, async (error: AxiosError) => {
  if (axios.isCancel(error)) throw new DOMException('The request was aborted.', 'AbortError');
  const config = error.config as (InternalAxiosRequestConfig & ClientConfig) | undefined;
  const response = error.response;
  if (!response || !config) {
    throw new ApiError(
      0,
      'NETWORK_ERROR',
      'Cannot reach Buildora. Check your connection and try again.',
    );
  }
  const apiError = await toApiError(response);
  if (!config._retried) {
    if (response.status === 401 && apiError.code === 'TOKEN_EXPIRED' && (await refreshSession())) {
      return http.request({ ...config, _retried: true } as ClientConfig);
    }
    if (response.status === 403 && apiError.code === 'CSRF_FAILED') {
      // A missing/rotated CSRF cookie: forget it, fetch a fresh one, retry once.
      document.cookie = 'bld_csrf=; Max-Age=0; path=/';
      return http.request({ ...config, _retried: true } as ClientConfig);
    }
  }
  throw apiError;
});

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  organizationId?: string | undefined;
  signal?: AbortSignal | undefined;
  query?: Record<string, string | number | undefined>;
  /** Extra request headers (e.g. Idempotency-Key). Never credentials: cookies carry those. */
  headers?: Record<string, string> | undefined;
}

/** `/api/v1` + path + query (empty values dropped). */
function apiUrl(path: string, query: ApiRequestOptions['query']): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== '') params.set(key, String(value));
  }
  return `${BASE}${path}${params.size > 0 ? `?${params.toString()}` : ''}`;
}

/** Internal: one request. `raw` sends bytes with their own Content-Type instead of JSON. */
interface SendOptions extends ApiRequestOptions {
  accept?: string;
  raw?: { data: Blob; contentType: string };
  responseType?: 'text' | 'blob';
}

function send<T>(path: string, options: SendOptions): Promise<AxiosResponse<T>> {
  const headers = new AxiosHeaders({
    ...options.headers,
    Accept: options.accept ?? 'application/json',
  });
  let data: unknown;
  if (options.raw) {
    headers.set('Content-Type', options.raw.contentType);
    data = options.raw.data;
  } else if (options.body !== undefined) {
    headers.set('Content-Type', 'application/json');
    data = JSON.stringify(options.body);
  }
  if (options.organizationId) headers.set('X-Organization-Id', options.organizationId);

  return http.request<T>({
    url: apiUrl(path, options.query),
    method: options.method ?? 'GET',
    headers,
    data,
    // The body is already serialised above; Axios must send it as-is.
    transformRequest: [(body: unknown) => body],
    responseType: options.responseType ?? 'text',
    ...(options.signal ? { signal: options.signal } : {}),
  });
}

/** Parses a JSON text body (requests ask Axios for text so an empty 204 body is no error). */
function jsonBody<T>(data: unknown): T {
  if (typeof data === 'string') return (data === '' ? undefined : JSON.parse(data)) as T;
  return data as T;
}

export async function apiRequest<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const res = await send<unknown>(path, options);
  if (res.status === 204) return undefined as T;
  return jsonBody<T>(res.data);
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
  const res = await send<Blob>(path, { accept: '*/*', ...options, responseType: 'blob' });
  const disposition = AxiosHeaders.from(res.headers as AxiosHeaders).get('Content-Disposition');
  return {
    blob: res.data,
    filename: filenameFromDisposition(typeof disposition === 'string' ? disposition : null),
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
