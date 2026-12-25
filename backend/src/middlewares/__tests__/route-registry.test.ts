import { Router } from 'express';
import { describe, expect, it } from 'vitest';
import { buildTestApp } from '../../test/helpers.js';
import { allowAnyMember, requirePermission } from '../require-permission.js';
import { TenantRouteRegistry, type RegisteredRoute } from '../route-registry.js';

const ok = () => undefined;

describe('tenant route registry (SEC-AC-02: deny by default)', () => {
  it('refuses to start when a tenant route declares no permission', () => {
    const registry = new TenantRouteRegistry();
    const parent = Router();
    const child = Router();
    child.get('/', requirePermission('org.member.view'), ok);
    child.delete('/:id', ok); // forgot requirePermission
    registry.mount(parent, '/things', child);
    expect(() => registry.assertGuarded()).toThrow(/DELETE \/things\/:id/);
  });

  it('accepts an explicit allowAnyMember() marker and records paths and permissions', () => {
    const registry = new TenantRouteRegistry();
    const parent = Router();
    const child = Router();
    child.get('/', allowAnyMember(), ok);
    child.put('/:id', requirePermission('org.role.manage', 'org.role.view'), ok);
    registry.mount(parent, '/things', child);
    expect(registry.assertGuarded()).toEqual([
      { method: 'GET', path: '/things', guard: { kind: 'any-member' } },
      {
        method: 'PUT',
        path: '/things/:id',
        guard: { kind: 'permission', permissions: ['org.role.manage', 'org.role.view'] },
      },
    ]);
  });

  it('refuses nested routers it cannot see into', () => {
    const registry = new TenantRouteRegistry();
    const parent = Router();
    const child = Router();
    child.use('/deeper', Router());
    registry.mount(parent, '/things', child);
    expect(() => registry.routes()).toThrow(/Nested router/);
  });

  it('every tenant route of the real app is guarded', () => {
    const routes = buildTestApp().locals['tenantRoutes'] as RegisteredRoute[];
    expect(routes.length).toBeGreaterThanOrEqual(14);
    expect(routes.every((r) => r.guard !== null)).toBe(true);
    expect(routes).toContainEqual({
      method: 'GET',
      path: '/audit-logs',
      guard: { kind: 'permission', permissions: ['org.audit.view'] },
    });
  });
});
