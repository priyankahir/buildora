import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  apiBlob,
  apiData,
  apiRequest,
  apiSendBlob,
  filenameFromDisposition,
} from './api-client';

type FetchArgs = [string, RequestInit | undefined];

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('api client', () => {
  let fetchMock: ReturnType<typeof vi.fn<(...args: FetchArgs) => Promise<Response>>>;

  beforeEach(() => {
    fetchMock = vi.fn<(...args: FetchArgs) => Promise<Response>>();
    vi.stubGlobal('fetch', fetchMock);
    document.cookie = 'bld_csrf=csrf-from-cookie; path=/';
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    document.cookie = 'bld_csrf=; Max-Age=0; path=/';
  });

  it('sends cookies, the CSRF header on writes, and the organization header', async () => {
    fetchMock.mockResolvedValue(json(200, { data: { ok: true } }));
    await apiData('/organization/members', {
      method: 'POST',
      body: { a: 1 },
      organizationId: 'org-1',
    });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/v1/organization/members');
    expect(init?.credentials).toBe('same-origin');
    const headers = init?.headers as Record<string, string>;
    expect(headers['X-CSRF-Token']).toBe('csrf-from-cookie');
    expect(headers['X-Organization-Id']).toBe('org-1');
  });

  it('does not send a CSRF header on reads', async () => {
    fetchMock.mockResolvedValue(json(200, { data: [] }));
    await apiData('/me/organizations');
    const headers = fetchMock.mock.calls[0]![1]?.headers as Record<string, string>;
    expect(headers['X-CSRF-Token']).toBeUndefined();
  });

  it('refreshes once on TOKEN_EXPIRED and retries the request', async () => {
    fetchMock
      .mockResolvedValueOnce(json(401, { error: { code: 'TOKEN_EXPIRED', message: 'expired' } }))
      .mockResolvedValueOnce(new Response(null, { status: 204 })) // POST /auth/refresh
      .mockResolvedValueOnce(json(200, { data: { id: 'u1' } }));
    await expect(apiData('/me')).resolves.toEqual({ id: 'u1' });
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([
      '/api/v1/me',
      '/api/v1/auth/refresh',
      '/api/v1/me',
    ]);
  });

  it('gives up when the refresh fails (signed out)', async () => {
    fetchMock
      .mockResolvedValueOnce(json(401, { error: { code: 'TOKEN_EXPIRED', message: 'expired' } }))
      .mockResolvedValueOnce(json(401, { error: { code: 'UNAUTHENTICATED', message: 'sign in' } }));
    await expect(apiData('/me')).rejects.toMatchObject({ status: 401, code: 'TOKEN_EXPIRED' });
  });

  it('turns error envelopes into ApiError with field details and request id', async () => {
    fetchMock.mockResolvedValue(
      json(422, {
        error: {
          code: 'VALIDATION_FAILED',
          message: 'Invalid',
          details: [{ field: 'slug', message: 'Taken' }],
          requestId: 'r-1',
        },
      }),
    );
    const error = await apiRequest('/organizations', { method: 'POST', body: {} }).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 422, code: 'VALIDATION_FAILED', requestId: 'r-1' });
    expect((error as ApiError).details).toEqual([{ field: 'slug', message: 'Taken' }]);
  });

  it('reports network failures in plain language', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(apiData('/me')).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
  });

  it('fetches a fresh CSRF token once on CSRF_FAILED and retries with it', async () => {
    fetchMock
      .mockResolvedValueOnce(json(403, { error: { code: 'CSRF_FAILED', message: 'csrf' } }))
      .mockResolvedValueOnce(json(200, { data: { csrfToken: 'fresh-token' } })) // GET /auth/csrf
      .mockResolvedValueOnce(json(200, { data: { saved: true } }));
    await expect(apiData('/organization/leads', { method: 'POST', body: {} })).resolves.toEqual({
      saved: true,
    });
    expect(fetchMock.mock.calls[1]![0]).toBe('/api/v1/auth/csrf');
    const retry = fetchMock.mock.calls[2]![1]?.headers as Record<string, string>;
    expect(retry['X-CSRF-Token']).toBe('fresh-token');
  });

  it('does not loop: a second CSRF_FAILED becomes an ApiError', async () => {
    fetchMock
      .mockResolvedValueOnce(json(403, { error: { code: 'CSRF_FAILED', message: 'csrf' } }))
      .mockResolvedValueOnce(json(200, { data: { csrfToken: 'fresh-token' } }))
      .mockResolvedValueOnce(json(403, { error: { code: 'CSRF_FAILED', message: 'csrf' } }));
    await expect(
      apiData('/organization/leads', { method: 'POST', body: {} }),
    ).rejects.toMatchObject({ status: 403, code: 'CSRF_FAILED' });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('passes an abort through as an AbortError (not an ApiError)', async () => {
    const controller = new AbortController();
    fetchMock.mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('aborted', 'AbortError'));
          });
        }),
    );
    const pending = apiData('/me', { signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('returns undefined for 204 and builds the query string without empty values', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    await expect(
      apiRequest('/organization/leads', { query: { q: 'a b', status: 'NEW,WON', empty: '' } }),
    ).resolves.toBeUndefined();
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/v1/organization/leads?q=a+b&status=NEW%2CWON');
  });

  describe('files', () => {
    const pdf = (disposition: string) =>
      new Response('%PDF-1.7', {
        status: 200,
        headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': disposition },
      });

    it('downloads a file with the server file name and the organization header', async () => {
      fetchMock.mockResolvedValue(pdf('attachment; filename="RCT-00001.pdf"'));
      const result = await apiBlob('/organization/finance/payments/p1/receipt.pdf', {
        organizationId: 'org-1',
      });
      expect(result.filename).toBe('RCT-00001.pdf');
      expect(await result.blob.text()).toBe('%PDF-1.7');
      const [url, init] = fetchMock.mock.calls[0]!;
      expect(url).toBe('/api/v1/organization/finance/payments/p1/receipt.pdf');
      expect((init?.headers as Record<string, string>)['X-Organization-Id']).toBe('org-1');
      expect(init?.credentials).toBe('same-origin');
    });

    it('still turns a JSON error body into ApiError when a file was expected', async () => {
      fetchMock.mockResolvedValue(
        json(422, { error: { code: 'INVALID_STATE', message: 'No receipt yet' } }),
      );
      await expect(apiBlob('/organization/x.pdf')).rejects.toMatchObject({
        status: 422,
        code: 'INVALID_STATE',
        message: 'No receipt yet',
      });
    });

    it('refreshes once and retries a file download', async () => {
      fetchMock
        .mockResolvedValueOnce(json(401, { error: { code: 'TOKEN_EXPIRED', message: 'expired' } }))
        .mockResolvedValueOnce(new Response(null, { status: 204 }))
        .mockResolvedValueOnce(pdf('attachment; filename=a.pdf'));
      await expect(apiBlob('/organization/a.pdf')).resolves.toMatchObject({ filename: 'a.pdf' });
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it('reads RFC 5987 file names and drops directory parts', () => {
      expect(
        filenameFromDisposition(
          `attachment; filename="fallback.pdf"; filename*=UTF-8''Allotment%20%E2%82%B9%20A-101.pdf`,
        ),
      ).toBe('Allotment ₹ A-101.pdf');
      expect(filenameFromDisposition('attachment; filename="a \\"b\\".pdf"')).toBe('a "b".pdf');
      expect(filenameFromDisposition('attachment; filename="../../etc/x.pdf"')).toBe('x.pdf');
      expect(filenameFromDisposition('attachment')).toBeNull();
      expect(filenameFromDisposition(null)).toBeNull();
    });

    it('sends raw bytes with the declared type, CSRF and the organization header', async () => {
      fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
      const file = new File(['png-bytes'], 'logo.png', { type: 'image/png' });
      await apiSendBlob('/api/v1/organization/documents/d1/content', file, {
        contentType: 'image/png',
        organizationId: 'org-1',
      });
      const [url, init] = fetchMock.mock.calls[0]!;
      expect(url).toBe('/api/v1/organization/documents/d1/content');
      expect(init?.method).toBe('PUT');
      expect(init?.body).toBe(file);
      const headers = init?.headers as Record<string, string>;
      expect(headers['Content-Type']).toBe('image/png');
      expect(headers['X-CSRF-Token']).toBe('csrf-from-cookie');
      expect(headers['X-Organization-Id']).toBe('org-1');
    });

    it('refuses to send cookies and CSRF to an address outside the API', async () => {
      const file = new Blob(['x'], { type: 'image/png' });
      for (const url of ['https://evil.example/upload', '//evil.example/x']) {
        await expect(apiSendBlob(url, file, { contentType: 'image/png' })).rejects.toMatchObject({
          code: 'INVALID_URL',
        });
      }
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });
});
