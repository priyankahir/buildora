/**
 * Content-Security-Policy for every page (docs/SECURITY.md §4, test XSS-02).
 *
 * Scripts: only those carrying this request's random nonce (Next.js adds it to its
 * own scripts) and what they load ('strict-dynamic'). An injected <script> or inline
 * event handler cannot run. Styles allow inline styles: the UI components position
 * popovers with style attributes, and inline CSS cannot run code.
 *
 * Files (Phase 6.5): locally they are served same-origin (`/api/v1/files/…`), which 'self'
 * covers. With S3 the browser uploads straight to the bucket (fetch → connect-src) and shows
 * the logo preview from it (img-src), so `storageOrigin` — ONE exact https origin, e.g.
 * `https://buildora-files.s3.ap-south-1.amazonaws.com` — is added to those two directives
 * only. Downloads are link navigations, which CSP does not restrict.
 */
export function buildCsp(nonce: string, isDev: boolean, storageOrigin?: string | null): string {
  const storage = storageOrigin ? ` ${storageOrigin}` : '';
  const directives = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' blob: data:${storage}`,
    "font-src 'self'",
    `connect-src 'self'${storage}${isDev ? ' ws: wss:' : ''}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(isDev ? [] : ['upgrade-insecure-requests']),
  ];
  return directives.join('; ');
}

/**
 * The file storage origin allowed by the CSP (`STORAGE_PUBLIC_ORIGIN`), or null. Only a bare
 * https origin is accepted — never a wildcard, path or other scheme — so a typo cannot open
 * the policy up.
 */
export function storageOriginFrom(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || !/^[a-z0-9.-]+$/i.test(url.hostname)) return null;
    if (url.origin !== value.replace(/\/$/, '')) return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** 128 bits of randomness, base64 — unguessable and unique per request. */
export function createNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}
