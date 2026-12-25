import { describe, expect, it } from 'vitest';
import {
  AUDIT_ACTION_LABELS,
  AUDIT_ACTIONS,
  auditLogQuerySchema,
  mfaConfirmSchema,
  mfaVerifySchema,
  roleInputSchema,
} from './security.js';

describe('roleInputSchema', () => {
  it('accepts catalogue permissions and rejects unknown ones', () => {
    expect(
      roleInputSchema.isValidSync({ name: 'Site lead', permissions: ['construction.view'] }),
    ).toBe(true);
    expect(roleInputSchema.isValidSync({ name: 'X', permissions: [] })).toBe(false);
    expect(roleInputSchema.isValidSync({ name: 'Bad', permissions: ['platform.superuser'] })).toBe(
      false,
    );
  });
});

describe('two-factor schemas', () => {
  it('normalises spaces in authenticator codes', () => {
    expect(mfaConfirmSchema.validateSync({ code: '123 456' }).code).toBe('123456');
    expect(mfaConfirmSchema.isValidSync({ code: '12345' })).toBe(false);
  });

  it('sign-in needs exactly one of code or recovery code', () => {
    expect(mfaVerifySchema.isValidSync({ code: '123456' })).toBe(true);
    expect(mfaVerifySchema.isValidSync({ recoveryCode: 'ABCDE-12345' })).toBe(true);
    expect(mfaVerifySchema.validateSync({ recoveryCode: 'ABCDE-12345' }).recoveryCode).toBe(
      'abcde-12345',
    );
    expect(mfaVerifySchema.isValidSync({ code: '', recoveryCode: '' })).toBe(false);
    expect(mfaVerifySchema.isValidSync({ code: '123456', recoveryCode: 'abcde-12345' })).toBe(
      false,
    );
  });
});

describe('audit log', () => {
  it('every action has a label and filters are whitelisted', () => {
    for (const action of AUDIT_ACTIONS) expect(AUDIT_ACTION_LABELS[action]).toBeTruthy();
    expect(auditLogQuerySchema.isValidSync({ action: 'member.removed' })).toBe(true);
    expect(auditLogQuerySchema.isValidSync({ action: 'drop.table' })).toBe(false);
    expect(auditLogQuerySchema.isValidSync({ pageSize: 500 })).toBe(false);
  });
});
