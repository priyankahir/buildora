import { NextResponse, type NextRequest } from 'next/server';
import { buildCsp, createNonce, storageOriginFrom } from '@/lib/csp';

/** Pages that need a signed-in user (convenience redirect only — see below). */
const PROTECTED = [/^\/$/, /^\/o(\/|$)/, /^\/select-organization(\/|$)/, /^\/account(\/|$)/];
const SESSION_COOKIES = ['__Host-bld_rt', 'bld_rt'];

/**
 * Runs before every page:
 * 1. Sets a strict, per-request nonce Content-Security-Policy (XSS defence in depth).
 * 2. Redirects to /login when there is no session cookie at all. This is a
 *    convenience, NOT security: every API call is authenticated and authorised by the
 *    backend (docs/SECURITY.md §3).
 */
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const hasSession = SESSION_COOKIES.some((name) => request.cookies.has(name));
  if (!hasSession && PROTECTED.some((re) => re.test(pathname))) {
    const login = new URL('/login', request.url);
    const next = `${pathname}${search}`;
    if (next !== '/') login.searchParams.set('next', next);
    return NextResponse.redirect(login);
  }

  const nonce = createNonce();
  const csp = buildCsp(
    nonce,
    process.env.NODE_ENV === 'development',
    // Production S3 only: the bucket origin for direct uploads and the logo preview.
    storageOriginFrom(process.env['STORAGE_PUBLIC_ORIGIN']),
  );
  // Next.js reads the nonce from the request's CSP header and adds it to its scripts.
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('Content-Security-Policy', csp);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('Content-Security-Policy', csp);
  return response;
}

export const config = {
  matcher: [
    {
      // Everything except the API (Express sets its own headers) and static assets.
      source: '/((?!api|_next/static|_next/image|favicon.ico|icon.svg).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};
