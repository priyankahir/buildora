import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SYSTEM_ROLE_TEMPLATES, type SystemRoleKey } from '@buildora/shared';
import type { RegisteredRoute } from '../../../middlewares/route-registry.js';
import { uuidv7 } from '../../../shared/ids.js';
import {
  addMember,
  buildDbTestApp,
  createOrganization,
  createUser,
  disconnectTestClients,
} from '../../../test/db.js';
import { hasTestDatabase, TEST_USER_HEADER, withCsrf } from '../../../test/helpers.js';

/**
 * SEC-AC-01: generated matrix — every tenant route × every built-in role.
 * The expected answer comes from data (route registry + role templates), so adding a
 * route or changing a role template is covered automatically.
 *
 * Requests use empty bodies and random ids: an ALLOWED call is refused later by
 * validation (422) or not found (404), never by the permission check (403).
 */
describe.skipIf(!hasTestDatabase)('route × role permission matrix (AC-01)', () => {
  const app = buildDbTestApp();
  const routes = app.locals['tenantRoutes'] as RegisteredRoute[];
  const users = new Map<SystemRoleKey, string>();
  let orgId = '';

  beforeAll(async () => {
    const owner = await createUser('Matrix Owner');
    orgId = (await createOrganization(owner.id, 'Matrix Builders')).id;
    users.set('ORG_OWNER', owner.id);
    for (const template of SYSTEM_ROLE_TEMPLATES) {
      if (template.key === 'ORG_OWNER') continue;
      const user = await createUser(`Matrix ${template.name}`);
      await addMember(orgId, owner.id, user.id, [template.key]);
      users.set(template.key, user.id);
    }
  }, 60_000);

  afterAll(async () => {
    await disconnectTestClients();
  });

  function call(route: RegisteredRoute, userId: string) {
    const url = `/api/v1/organization${route.path === '/' ? '' : route.path}`.replace(
      /:[A-Za-z]+/g,
      () => uuidv7(),
    );
    const agent = request(app);
    const base =
      route.method === 'GET'
        ? agent.get(url)
        : withCsrf(
            route.method === 'POST'
              ? agent.post(url)
              : route.method === 'PUT'
                ? agent.put(url)
                : route.method === 'PATCH'
                  ? agent.patch(url)
                  : agent.delete(url),
          );
    return base.set(TEST_USER_HEADER, userId).set('X-Organization-Id', orgId).send({});
  }

  it('covers every registered route', () => {
    expect(routes.length).toBeGreaterThanOrEqual(14);
  });

  for (const template of SYSTEM_ROLE_TEMPLATES) {
    it(`${template.name}: allowed exactly where the role template grants the permission`, async () => {
      const userId = users.get(template.key);
      expect(userId).toBeDefined();
      const held = new Set<string>(template.permissions);
      const mismatches: string[] = [];
      for (const route of routes) {
        const guard = route.guard;
        const expectedAllowed =
          guard?.kind === 'any-member' ||
          ((guard?.kind === 'permission' || guard?.kind === 'scoped-permission') &&
            guard.permissions.every((p) => held.has(p))) ||
          ((guard?.kind === 'scoped-any-permission' || guard?.kind === 'any-permission') &&
            guard.permissions.some((p) => held.has(p)));
        const res = await call(route, userId!);
        const allowed = res.status !== 403;
        if (allowed !== expectedAllowed) {
          mismatches.push(`${route.method} ${route.path} → ${res.status}`);
        }
        expect(res.status).toBeLessThan(500);
      }
      expect(mismatches).toEqual([]);
    }, 60_000);
  }
});
