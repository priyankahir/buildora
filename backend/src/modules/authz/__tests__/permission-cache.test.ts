import { describe, expect, it } from 'vitest';
import { toPermissionSet } from '../authz.service.js';
import { PermissionCache } from '../permission-cache.js';

const grants = (keys: string[]) => ({
  roles: ['Role'],
  permissions: toPermissionSet(keys),
  projectPermissions: new Map(),
});

describe('PermissionCache', () => {
  it('is keyed by member AND version: a bumped version never reuses old grants', () => {
    const cache = new PermissionCache();
    cache.set('m1', 1, grants(['project.view']));
    expect(cache.get('m1', 1)?.permissions.has('project.view')).toBe(true);
    expect(cache.get('m1', 2)).toBeUndefined();
    expect(cache.get('m2', 1)).toBeUndefined();
  });

  it('evicts the least recently used entries beyond its size limit', () => {
    const cache = new PermissionCache(2);
    cache.set('a', 1, grants([]));
    cache.set('b', 1, grants([]));
    cache.get('a', 1); // a is now most recent
    cache.set('c', 1, grants([]));
    expect(cache.size).toBe(2);
    expect(cache.get('b', 1)).toBeUndefined();
    expect(cache.get('a', 1)).toBeDefined();
    expect(cache.get('c', 1)).toBeDefined();
  });
});

describe('toPermissionSet', () => {
  it('unions keys and ignores unknown ones (never grants what code does not define)', () => {
    const set = toPermissionSet(['project.view', 'project.view', 'legacy.removed.permission']);
    expect([...set]).toEqual(['project.view']);
  });
});
