import type { NextConfig } from 'next';

/**
 * Same-origin deployment (decision D-1): the browser only ever talks to the web
 * origin. `/api/*` is forwarded to the Express API, so auth cookies can be
 * host-only and no CORS is needed. In production the load balancer does this
 * routing; locally this rewrite does.
 */
const apiOrigin = process.env['API_INTERNAL_URL'] ?? 'http://localhost:4000';

const nextConfig: NextConfig = {
  // End-to-end tests build into their own folder (pointing at the test API on another port),
  // so they never overwrite the normal build or a running `next dev`.
  distDir: process.env['NEXT_DIST_DIR'] ?? '.next',
  reactStrictMode: true,
  poweredByHeader: false,
  typedRoutes: true,
  // `/api/*` belongs to Express (in production the load balancer routes it there
  // directly). Next's automatic trailing-slash redirects would fight Express's own
  // (e.g. a redirect loop on /api/docs), so Next must not rewrite slashes.
  skipTrailingSlashRedirect: true,

  async rewrites() {
    return [
      // Keep a trailing slash when forwarding (the generic rule below drops it).
      { source: '/api/:path*/', destination: `${apiOrigin}/api/:path*/` },
      { source: '/api/:path*', destination: `${apiOrigin}/api/:path*` },
    ];
  },

  async headers() {
    // The per-request nonce Content-Security-Policy is set in src/proxy.ts.
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
    ];
  },
};

export default nextConfig;
