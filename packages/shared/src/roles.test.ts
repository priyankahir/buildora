import { describe, expect, it } from 'vitest';
import { ALL_PERMISSION_KEYS, PERMISSIONS, isPermissionKey } from './permissions.js';
import { SYSTEM_ROLE_KEYS, SYSTEM_ROLE_TEMPLATES, getSystemRoleTemplate } from './roles.js';

describe('permission catalogue', () => {
  it('uses module.resource.action style keys', () => {
    for (const key of ALL_PERMISSION_KEYS) {
      expect(key, key).toMatch(/^[a-z_]+(\.[a-z_]+){1,2}$/);
    }
  });

  it('recognises known and unknown keys', () => {
    expect(isPermissionKey('project.view')).toBe(true);
    expect(isPermissionKey('project.destroy_everything')).toBe(false);
    expect(isPermissionKey('toString')).toBe(false);
  });
});

describe('system role templates', () => {
  it('defines every system role exactly once', () => {
    expect(SYSTEM_ROLE_TEMPLATES.map((t) => t.key).sort()).toEqual([...SYSTEM_ROLE_KEYS].sort());
  });

  it('only references catalogue permissions, without duplicates', () => {
    for (const role of SYSTEM_ROLE_TEMPLATES) {
      expect(new Set(role.permissions).size, role.key).toBe(role.permissions.length);
      for (const key of role.permissions)
        expect(isPermissionKey(key), `${role.key}:${key}`).toBe(true);
    }
  });

  it('gives the Owner every permission and Admin everything except billing and View as', () => {
    expect(getSystemRoleTemplate('ORG_OWNER').permissions).toHaveLength(ALL_PERMISSION_KEYS.length);
    const admin = getSystemRoleTemplate('ADMIN').permissions;
    expect(admin).not.toContain('org.billing.manage');
    expect(admin).not.toContain('org.member.impersonate');
    expect(admin).toHaveLength(ALL_PERMISSION_KEYS.length - 2);
  });

  it('keeps Read Only free of changes, exports, KYC and audit access', () => {
    const readOnly = getSystemRoleTemplate('READ_ONLY').permissions;
    expect(readOnly.length).toBeGreaterThan(10);
    for (const key of readOnly) {
      expect(key.endsWith('.view') || key.endsWith('.view_all'), key).toBe(true);
      expect('sensitive' in PERMISSIONS[key], key).toBe(false);
    }
    expect(readOnly).not.toContain('customer.kyc.view');
    expect(readOnly).not.toContain('org.audit.view');
  });

  it('keeps Sales Executives away from internal pricing and approvals (decision PD-5)', () => {
    const exec = getSystemRoleTemplate('SALES_EXECUTIVE').permissions;
    expect(exec).not.toContain('property.pricing.view');
    expect(exec).not.toContain('booking.approve');
    expect(exec).not.toContain('crm.lead.view_all');
    expect(exec).toContain('crm.lead.view_own');
  });

  it('never lets non-admin roles manage members, roles or billing', () => {
    const privileged = ['org.member.manage', 'org.role.manage', 'org.billing.manage'] as const;
    for (const role of SYSTEM_ROLE_TEMPLATES) {
      if (role.key === 'ORG_OWNER' || role.key === 'ADMIN') continue;
      for (const key of privileged)
        expect(role.permissions, `${role.key}:${key}`).not.toContain(key);
    }
  });
});
