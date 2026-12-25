import { NextResponse, type NextRequest } from 'next/server';

/**
 * Convenience redirect only — NOT security. If there is no session cookie at all,
 * send the visitor to /login instead of rendering an empty workspace. Every API call
 * is still authenticated and authorised by the backend (docs/SECURITY.md §3).
 */
const SESSION_COOKIES = ['__Host-bld_rt', 'bld_rt'];

export function proxy(request: NextRequest) {
  const hasSession = SESSION_COOKIES.some((name) => request.cookies.has(name));
  if (hasSession) return NextResponse.next();
  const login = new URL('/login', request.url);
  const next = `${request.nextUrl.pathname}${request.nextUrl.search}`;
  if (next !== '/') login.searchParams.set('next', next);
  return NextResponse.redirect(login);
}

export const config = {
  matcher: ['/', '/o/:path*', '/select-organization', '/account/:path*'],
};
