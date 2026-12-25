import { describe, expect, it } from 'vitest';
import { ALL_PERMISSION_KEYS, getSystemRoleTemplate, type PermissionKey } from '@buildora/shared';
import { NAV_SECTIONS, visibleNavigation, visibleQuickCreate, workspaceHref } from '../navigation';

const permsOf = (key: Parameters<typeof getSystemRoleTemplate>[0]) =>
  new Set<PermissionKey>(getSystemRoleTemplate(key).permissions);

const labels = (perms: Set<PermissionKey>) =>
  visibleNavigation(perms).flatMap((s) => s.items.map((i) => i.label));

describe('navigation', () => {
  it('shows every module to the Owner', () => {
    const all = NAV_SECTIONS.flatMap((s) => s.items.map((i) => i.label));
    expect(labels(new Set(ALL_PERMISSION_KEYS))).toEqual(all);
  });

  it('hides modules a Sales Executive cannot use', () => {
    const visible = labels(permsOf('SALES_EXECUTIVE'));
    expect(visible).toContain('CRM & Leads');
    expect(visible).toContain('Bookings & Sales');
    expect(visible).not.toContain('Roles & Permissions');
    expect(visible).not.toContain('HR & Employees');
    expect(visible).not.toContain('Procurement');
  });

  it('always shows Dashboard and Notifications, and drops empty sections', () => {
    const sections = visibleNavigation(new Set());
    expect(sections.flatMap((s) => s.items.map((i) => i.label))).toEqual([
      'Dashboard',
      'Notifications',
    ]);
    expect(sections.every((s) => s.items.length > 0)).toBe(true);
  });

  it('offers only permitted quick-create actions', () => {
    const readOnly = visibleQuickCreate(permsOf('READ_ONLY'));
    expect(readOnly).toEqual([]);
    const accountant = visibleQuickCreate(permsOf('ACCOUNTANT')).map((a) => a.label);
    expect(accountant).toContain('Payment');
    expect(accountant).not.toContain('Lead');
  });

  it('builds workspace URLs and encodes the slug', () => {
    expect(workspaceHref('sunrise-builders', '/projects')).toBe('/o/sunrise-builders/projects');
    expect(workspaceHref('a/b', '/x')).toBe('/o/a%2Fb/x');
  });
});
