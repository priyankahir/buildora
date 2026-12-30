import { describe, expect, it } from 'vitest';
import type { PermissionKey } from '@buildora/shared';
import type { TenantContext } from '../../../types/context.js';
import { canManageVendor, canViewVendor, vendorVisibilityWhere } from '../vendor-access.js';

const ctx = (...keys: PermissionKey[]): TenantContext => ({
  userId: 'u',
  organizationId: 'o',
  memberId: 'm',
  memberName: 'Member',
  roles: [],
  permissions: new Set(keys),
  projectPermissions: new Map(),
  requestId: undefined,
  ip: null,
  userAgent: null,
});

const supplier = { isSupplier: true, isContractor: false };
const contractor = { isSupplier: false, isContractor: true };
const both = { isSupplier: true, isContractor: true };

describe('vendor access by kind', () => {
  it('sees a vendor with the view permission of any of its kinds', () => {
    const c = ctx('contractor.view');
    expect(canViewVendor(c, contractor)).toBe(true);
    expect(canViewVendor(c, both)).toBe(true);
    expect(canViewVendor(c, supplier)).toBe(false);
  });

  it('changes a vendor only with the manage permission of every kind, before and after', () => {
    const c = ctx('contractor.manage');
    expect(canManageVendor(c, contractor)).toBe(true);
    expect(canManageVendor(c, both)).toBe(false);
    // Turning a supplier into a contractor still needs the supplier permission.
    expect(canManageVendor(c, supplier, contractor)).toBe(false);
    expect(canManageVendor(ctx('vendor.manage', 'contractor.manage'), supplier, both)).toBe(true);
    expect(canManageVendor(c, { isSupplier: false, isContractor: false })).toBe(false);
  });

  it('filters lists to the visible kinds', () => {
    expect(vendorVisibilityWhere(ctx('vendor.view', 'contractor.view'))).toEqual({});
    expect(vendorVisibilityWhere(ctx('vendor.view'))).toEqual({ isSupplier: true });
    expect(vendorVisibilityWhere(ctx('contractor.view'))).toEqual({ isContractor: true });
    expect(vendorVisibilityWhere(ctx())).toEqual({ id: { in: [] } });
  });
});
