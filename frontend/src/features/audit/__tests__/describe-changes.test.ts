import { describe, expect, it } from 'vitest';
import { describeChanges } from '../audit-log-view';

describe('describeChanges', () => {
  it('shows before → after for changed fields', () => {
    expect(
      describeChanges({ before: { status: 'ACTIVE' }, after: { status: 'SUSPENDED' } }),
    ).toEqual(['Status: ACTIVE → SUSPENDED']);
  });

  it('formats lists, booleans and empty values', () => {
    expect(
      describeChanges({
        before: { roles: ['Admin'], requireMfa: false },
        after: { roles: [], requireMfa: true },
      }),
    ).toEqual(['Roles: Admin → —', 'Require two-factor: No → Yes']);
  });

  it('shows one-sided values without an arrow and hides internal ids', () => {
    expect(
      describeChanges({
        before: null,
        after: { permissionsAdded: ['org.member.view'], invitationId: 'x' },
      }),
    ).toEqual(['Permissions added: org.member.view']);
  });
});
