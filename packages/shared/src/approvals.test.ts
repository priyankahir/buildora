import { describe, expect, it } from 'vitest';
import {
  approvalDecisionSchema,
  approvalRuleInputSchema,
  MAX_APPROVAL_STEPS,
} from './approvals.js';

const ROLE = '01900000-0000-7000-8000-0000000000b1';
const rule = (steps: { roleId: string }[], extra: object = {}) => ({
  name: 'Large adjustments',
  entityType: 'STOCK_ADJUSTMENT',
  projectId: null,
  steps,
  ...extra,
});

describe('approval schemas', () => {
  it('a rejection needs a reason; an approval does not', () => {
    expect(approvalDecisionSchema.isValidSync({ decision: 'APPROVE', version: 1 })).toBe(true);
    expect(approvalDecisionSchema.isValidSync({ decision: 'REJECT', version: 1 })).toBe(false);
    expect(
      approvalDecisionSchema.isValidSync({ decision: 'REJECT', comment: '  ', version: 1 }),
    ).toBe(false);
    expect(
      approvalDecisionSchema.isValidSync({ decision: 'REJECT', comment: 'Recount', version: 1 }),
    ).toBe(true);
  });

  it('rules have 1 to 5 steps, each a role', () => {
    expect(approvalRuleInputSchema.isValidSync(rule([]))).toBe(false);
    expect(approvalRuleInputSchema.isValidSync(rule([{ roleId: ROLE }]))).toBe(true);
    const tooMany = Array.from({ length: MAX_APPROVAL_STEPS + 1 }, () => ({ roleId: ROLE }));
    expect(approvalRuleInputSchema.isValidSync(rule(tooMany))).toBe(false);
    expect(() => approvalRuleInputSchema.validateSync(rule([{ roleId: '' }]))).toThrow(
      'Choose a role',
    );
  });

  it('an empty amount means any amount; negative or fractional paise are refused', () => {
    expect(
      approvalRuleInputSchema.validateSync(rule([{ roleId: ROLE }], { minAmount: '' })),
    ).toMatchObject({ minAmount: '0', projectId: null });
    expect(approvalRuleInputSchema.isValidSync(rule([{ roleId: ROLE }], { minAmount: '-1' }))).toBe(
      false,
    );
    expect(
      approvalRuleInputSchema.isValidSync(rule([{ roleId: ROLE }], { minAmount: '10.005' })),
    ).toBe(false);
  });
});
