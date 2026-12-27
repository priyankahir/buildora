import type { Request } from 'express';
import { describe, expect, it, vi } from 'vitest';
import type { PermissionKey } from '@buildora/shared';
import {
  requireAnyScopedPermission,
  ROUTE_GUARD,
  type GuardedHandler,
} from '../../../middlewares/require-permission.js';
import { AppError } from '../../../shared/errors/app-error.js';
import { silentLogger } from '../../../test/helpers.js';
import type { TenantContext } from '../../../types/context.js';

function requestFor(
  orgWide: PermissionKey[],
  perProject: Record<string, PermissionKey[]> = {},
): Request {
  const tenant: Partial<TenantContext> = {
    userId: '0195f0c4-0000-7000-8000-000000000001',
    organizationId: '0195f0c4-0000-7000-8000-000000000002',
    memberId: '0195f0c4-0000-7000-8000-000000000003',
    permissions: new Set(orgWide),
    projectPermissions: new Map(
      Object.entries(perProject).map(([id, keys]) => [id, new Set(keys)]),
    ),
  };
  return { tenant, log: silentLogger } as unknown as Request;
}

describe('requireAnyScopedPermission (CRM lists: view own OR view all)', () => {
  const guard = requireAnyScopedPermission('crm.lead.view_own', 'crm.lead.view_all');

  function run(req: Request): unknown {
    const next = vi.fn();
    // The guard never touches the response object.
    const call = guard as unknown as (req: Request, res: undefined, next: () => void) => void;
    try {
      call(req, undefined, next);
    } catch (err) {
      return err;
    }
    expect(next).toHaveBeenCalledOnce();
    return null;
  }

  it('lets in a member holding any one of the keys, organization-wide or in one project', () => {
    expect(run(requestFor(['crm.lead.view_own']))).toBeNull();
    expect(run(requestFor(['crm.lead.view_all']))).toBeNull();
    expect(run(requestFor([], { p1: ['crm.lead.view_own'] }))).toBeNull();
  });

  it('refuses a member holding none of them anywhere (403)', () => {
    const err = run(requestFor(['hr.employee.view'], { p1: ['project.view'] }));
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).status).toBe(403);
  });

  it('declares itself to the route registry', () => {
    expect((guard as GuardedHandler)[ROUTE_GUARD]).toEqual({
      kind: 'scoped-any-permission',
      permissions: ['crm.lead.view_own', 'crm.lead.view_all'],
    });
  });
});
