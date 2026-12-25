/**
 * Content-Security-Policy for every page (docs/SECURITY.md §4, test XSS-02).
 *
 * Scripts: only those carrying this request's random nonce (Next.js adds it to its
 * own scripts) and what they load ('strict-dynamic'). An injected <script> or inline
 * event handler cannot run. Styles allow inline styles: the UI components position
 * popovers with style attributes, and inline CSS cannot run code.
 */
export function buildCsp(nonce: string, isDev: boolean): string {
  const directives = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "font-src 'self'",
    `connect-src 'self'${isDev ? ' ws: wss:' : ''}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(isDev ? [] : ['upgrade-insecure-requests']),
  ];
  return directives.join('; ');
}

/** 128 bits of randomness, base64 — unguessable and unique per request. */
export function createNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}
