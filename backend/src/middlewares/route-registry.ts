import type { Router } from 'express';
import { ROUTE_GUARD, type GuardedHandler, type RouteGuard } from './require-permission.js';

export interface RegisteredRoute {
  method: string;
  /** Path below /api/v1/organization, e.g. "/members/:memberId". */
  path: string;
  guard: RouteGuard | null;
}

interface RouteLayer {
  route?: { path: unknown; methods: Record<string, boolean>; stack: { handle: unknown }[] };
  handle?: { stack?: unknown };
}

function joinPath(prefix: string, path: string): string {
  const joined = `${prefix === '/' ? '' : prefix}${path === '/' ? '' : path}`;
  return joined === '' ? '/' : joined;
}

/**
 * Registry of every tenant route (docs/SECURITY.md §3 "deny by default", test AC-02).
 *
 * Tenant routers are mounted through `mount()`, which records them. `assertGuarded()`
 * runs when the app is created: if any route has neither `requirePermission(...)` nor
 * `allowAnyMember()`, the API refuses to start. The same list drives the generated
 * route × role permission test (AC-01).
 */
export class TenantRouteRegistry {
  private readonly mounts: { prefix: string; router: Router }[] = [];

  mount(parent: Router, prefix: string, router: Router): void {
    parent.use(prefix, router);
    this.mounts.push({ prefix, router });
  }

  routes(): RegisteredRoute[] {
    const result: RegisteredRoute[] = [];
    for (const { prefix, router } of this.mounts) {
      for (const layer of router.stack as unknown as RouteLayer[]) {
        if (!layer.route) {
          // A router nested inside a mounted router would hide its routes from this
          // audit. Fail loudly instead of silently skipping them.
          if (layer.handle && Array.isArray(layer.handle.stack)) {
            throw new Error(
              `Nested router under "${prefix}" is not supported by the route registry; mount it with registry.mount().`,
            );
          }
          continue;
        }
        const { route } = layer;
        if (typeof route.path !== 'string') {
          throw new Error(`Route under "${prefix}" must use a string path.`);
        }
        const guard =
          route.stack
            .map((l) => (l.handle as GuardedHandler | undefined)?.[ROUTE_GUARD])
            .find((g): g is RouteGuard => g !== undefined) ?? null;
        for (const method of Object.keys(route.methods).filter((m) => route.methods[m])) {
          result.push({ method: method.toUpperCase(), path: joinPath(prefix, route.path), guard });
        }
      }
    }
    return result;
  }

  /** Throws (prevents startup) when a tenant route has no declared guard. */
  assertGuarded(): RegisteredRoute[] {
    const routes = this.routes();
    const unguarded = routes.filter((r) => r.guard === null);
    if (unguarded.length > 0) {
      throw new Error(
        `Tenant routes without requirePermission()/allowAnyMember(): ${unguarded
          .map((r) => `${r.method} ${r.path}`)
          .join(', ')}`,
      );
    }
    return routes;
  }
}
