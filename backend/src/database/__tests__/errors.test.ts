import { describe, expect, it } from 'vitest';
import { isUniqueViolation } from '../errors.js';

/** Shape produced by Prisma 7 with @prisma/adapter-pg (captured from a real P2002). */
const adapterError = (index: string) => ({
  code: 'P2002',
  meta: {
    modelName: 'Role',
    driverAdapterError: {
      name: 'DriverAdapterError',
      cause: {
        originalCode: '23505',
        originalMessage: `duplicate key value violates unique constraint "${index}"`,
        kind: 'UniqueConstraintViolation',
        constraint: { index },
        table: 'x',
      },
    },
  },
});

describe('isUniqueViolation', () => {
  it('matches the field against the violated constraint', () => {
    expect(isUniqueViolation(adapterError('roles_organization_id_name_key'), 'name')).toBe(true);
    expect(isUniqueViolation(adapterError('projects_organization_id_code_key'), 'code')).toBe(true);
  });

  it('does not match words that only appear elsewhere in the error metadata', () => {
    // Regression: "name" used to match every adapter error via "name":"DriverAdapterError".
    expect(isUniqueViolation(adapterError('floors_building_id_level_key'), 'name')).toBe(false);
    expect(isUniqueViolation(adapterError('floors_building_id_level_key'), 'code')).toBe(false);
  });

  it('supports the classic meta.target column list and plain checks', () => {
    expect(isUniqueViolation({ code: 'P2002', meta: { target: ['email'] } }, 'email')).toBe(true);
    expect(isUniqueViolation({ code: 'P2002', meta: { target: ['slug'] } }, 'email')).toBe(false);
    expect(isUniqueViolation({ code: 'P2002' })).toBe(true);
    expect(isUniqueViolation({ code: 'P2003' })).toBe(false);
    expect(isUniqueViolation(new Error('x'), 'email')).toBe(false);
  });
});
