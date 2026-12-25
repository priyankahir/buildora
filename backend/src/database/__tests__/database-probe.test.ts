import { describe, expect, it } from 'vitest';
import { assertSafeDatabaseRole, UnsafeDatabaseRoleError } from '../database-probe.js';
import { fakeDatabase, SAFE_ROLE } from '../../test/helpers.js';

describe('assertSafeDatabaseRole', () => {
  it('accepts the least-privileged application role', async () => {
    await expect(assertSafeDatabaseRole(fakeDatabase())).resolves.toEqual(SAFE_ROLE);
  });

  it.each([
    { isSuperuser: true, bypassesRls: false, expected: 'SUPERUSER' },
    { isSuperuser: false, bypassesRls: true, expected: 'BYPASSRLS' },
  ])('refuses a role with $expected', async ({ isSuperuser, bypassesRls, expected }) => {
    const database = fakeDatabase({
      getRoleInfo: () => Promise.resolve({ roleName: 'postgres', isSuperuser, bypassesRls }),
    });
    const attempt = assertSafeDatabaseRole(database);
    await expect(attempt).rejects.toBeInstanceOf(UnsafeDatabaseRoleError);
    await expect(attempt).rejects.toThrow(expected);
  });
});
