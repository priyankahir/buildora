import 'server-only';
import { connection } from 'next/server';

export type ApiStatus = 'ready' | 'degraded' | 'unreachable';

const apiOrigin = process.env['API_INTERNAL_URL'] ?? 'http://localhost:4000';

/** Server-side check of the API's readiness endpoint (used by the Phase 1 status page). */
export async function getApiStatus(): Promise<ApiStatus> {
  await connection(); // always evaluate per request, never at build time
  try {
    const res = await fetch(`${apiOrigin}/api/v1/health/ready`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(3_000),
    });
    return res.ok ? 'ready' : 'degraded';
  } catch {
    return 'unreachable';
  }
}
