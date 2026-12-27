import { describe, expect, it } from 'vitest';
import {
  duplicateQuerySchema,
  leadConvertSchema,
  leadInputSchema,
  leadListQuerySchema,
  leadStatusSchema,
  MANUAL_LEAD_STATUSES,
} from './crm.js';
import {
  customerInputSchema,
  kycDecisionSchema,
  kycInputSchema,
  maskAadhaarLast4,
  maskPan,
  normalizeEmail,
  normalizePhone,
} from './customers.js';

describe('normalizePhone', () => {
  it.each([
    ['98123 45678', '+919812345678'],
    ['098123-45678', '+919812345678'],
    ['+91 98123 45678', '+919812345678'],
    ['919812345678', '+919812345678'],
    ['0091 98123 45678', '+919812345678'],
    ['+1 (415) 555-0100', '+14155550100'],
  ])('%s → %s', (input, expected) => {
    expect(normalizePhone(input)).toBe(expected);
  });

  it.each(['', '   ', '12345', 'abc', '+0123456789', '1234567890123456'])('rejects %j', (input) => {
    expect(normalizePhone(input)).toBeNull();
  });

  it('handles null and undefined', () => {
    expect(normalizePhone(null)).toBeNull();
    expect(normalizePhone(undefined)).toBeNull();
  });
});

describe('normalizeEmail', () => {
  it('trims and lower-cases', () => {
    expect(normalizeEmail('  Asha.P@Example.COM ')).toBe('asha.p@example.com');
    expect(normalizeEmail('')).toBeNull();
    expect(normalizeEmail(null)).toBeNull();
  });
});

describe('KYC masking', () => {
  it('shows only the last 4 characters of a PAN', () => {
    expect(maskPan('ABCPE1234F')).toBe('XXXXXX234F');
  });
  it('formats Aadhaar last 4 digits', () => {
    expect(maskAadhaarLast4('4321')).toBe('XXXX-XXXX-4321');
  });
});

describe('kycInputSchema', () => {
  it('upper-cases a PAN and strips Aadhaar separators', () => {
    const v = kycInputSchema.validateSync({ pan: ' abcpe1234f ', aadhaar: '2345 6789-0123' });
    expect(v).toMatchObject({ pan: 'ABCPE1234F', aadhaar: '234567890123' });
  });
  it('treats empty strings as removal and omitted fields as unchanged', () => {
    expect(kycInputSchema.validateSync({ pan: '' })).toEqual({ pan: null });
    expect(kycInputSchema.validateSync({})).toEqual({});
  });
  it('rejects malformed numbers', () => {
    expect(() => kycInputSchema.validateSync({ pan: 'ABC1234567' })).toThrow();
    expect(() => kycInputSchema.validateSync({ aadhaar: '123456789012' })).toThrow(); // starts with 1
    expect(() => kycInputSchema.validateSync({ aadhaar: '23456789012' })).toThrow(); // 11 digits
  });
});

describe('kycDecisionSchema', () => {
  it('requires a reason only when rejecting', () => {
    expect(() => kycDecisionSchema.validateSync({ decision: 'REJECTED', version: 1 })).toThrow();
    expect(kycDecisionSchema.validateSync({ decision: 'VERIFIED', version: 1 })).toMatchObject({
      decision: 'VERIFIED',
    });
  });
});

describe('customerInputSchema', () => {
  const base = { fullName: 'Asha Patel', phone: '9812345678' };
  it('accepts a minimal customer and nulls optional fields', () => {
    const v = customerInputSchema.validateSync(base);
    expect(v).toMatchObject({ fullName: 'Asha Patel', email: null, dateOfBirth: null });
  });
  it('rejects a bad phone, a future birth date and a bad PIN code', () => {
    expect(() => customerInputSchema.validateSync({ ...base, phone: '123' })).toThrow();
    expect(() =>
      customerInputSchema.validateSync({ ...base, dateOfBirth: '2999-01-01' }),
    ).toThrow();
    expect(() => customerInputSchema.validateSync({ ...base, pincode: '12345' })).toThrow();
  });
});

describe('lead schemas', () => {
  const base = { fullName: 'Ravi Shah', phone: '+91 99887 76655' };

  it('defaults optional fields and keeps budgets as strings', () => {
    const v = leadInputSchema.validateSync({ ...base, budgetMin: 5000000, budgetMax: '7500000' });
    expect(v).toMatchObject({ budgetMin: '5000000', budgetMax: '7500000', projectId: null });
  });

  it('rejects a maximum budget below the minimum', () => {
    expect(() =>
      leadInputSchema.validateSync({ ...base, budgetMin: '8000000', budgetMax: '7000000' }),
    ).toThrow(/at least the minimum/);
  });

  it('never accepts WON as a manual status', () => {
    expect(MANUAL_LEAD_STATUSES).not.toContain('WON');
    expect(() => leadStatusSchema.validateSync({ status: 'WON', version: 1 })).toThrow();
  });

  it('requires a lost reason for LOST and strips it otherwise', () => {
    expect(() => leadStatusSchema.validateSync({ status: 'LOST', version: 1 })).toThrow();
    expect(
      leadStatusSchema.validateSync({ status: 'CONTACTED', lostReason: 'x', version: 1 }),
    ).not.toHaveProperty('lostReason');
  });

  it('parses comma-separated status filters and validates the assignee filter', () => {
    expect(leadListQuerySchema.validateSync({ status: 'NEW,CONTACTED' }).status).toEqual([
      'NEW',
      'CONTACTED',
    ]);
    expect(() => leadListQuerySchema.validateSync({ assignee: 'someone' })).toThrow();
    expect(leadListQuerySchema.validateSync({ assignee: 'me' }).assignee).toBe('me');
  });

  it('conversion needs a customer id for "existing" and customer fields for "new"', () => {
    expect(() => leadConvertSchema.validateSync({ mode: 'existing', version: 1 })).toThrow();
    expect(() => leadConvertSchema.validateSync({ mode: 'new', version: 1 })).toThrow();
    const v = leadConvertSchema.validateSync({
      mode: 'new',
      customer: { fullName: 'Ravi Shah', phone: '9988776655' },
      customerId: '0195f0c4-0000-7000-8000-000000000000',
      version: 1,
    });
    expect(v).not.toHaveProperty('customerId');
  });

  it('duplicate lookup needs a phone or an email', () => {
    expect(() => duplicateQuerySchema.validateSync({})).toThrow();
    expect(duplicateQuerySchema.validateSync({ email: 'a@b.in' })).toMatchObject({
      email: 'a@b.in',
    });
  });
});
