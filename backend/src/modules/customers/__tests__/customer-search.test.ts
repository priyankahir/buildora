import { describe, expect, it } from 'vitest';
import { customerSearchWhere, phoneSearch } from '../customer-search.js';

describe('phoneSearch', () => {
  it.each([
    ['98123 45678', '+919812345678'],
    ['9812345678', '+919812345678'],
    ['+91-98123-45678', '+919812345678'],
    ['+91 98123 45678', '+919812345678'],
    ['098123 45678', '+919812345678'],
    ['0091 98123 45678', '+919812345678'],
    ['919812345678', '+919812345678'],
    ['(080) 2345 6789', '+918023456789'],
    ['+44 20 7946 0958', '+442079460958'],
    ['+1 415 555 2671', '+14155552671'],
  ])('a complete number %j is matched exactly as %s', (q, normalized) => {
    expect(phoneSearch(q)).toEqual({ kind: 'exact', value: normalized });
  });

  it.each([
    ['98123', '98123'],
    ['45678', '45678'],
    ['098123', '98123'],
    // 8 or 9 typed digits are a number still being typed, not a foreign number.
    ['98123456', '98123456'],
    ['981234567', '981234567'],
    // +91 with fewer than 10 national digits: still typing.
    ['+91 98123 4567', '91981234567'],
    ['+91 99887', '9199887'],
  ])('a partial number %j is matched on its digits %s', (q, digits) => {
    expect(phoneSearch(q)).toEqual({ kind: 'digits', value: digits });
  });

  it.each(['ravi', 'CUS-00012', 'ravi@example.com', '12', '00012', '+91', '+', '-', '123'])(
    '%j is not searched as a phone number',
    (q) => {
      expect(phoneSearch(q)).toBeNull();
    },
  );
});

describe('customerSearchWhere', () => {
  it('matches text against name, code and (lower-cased) email', () => {
    expect(customerSearchWhere('Ravi.K@Example.COM')).toEqual({
      OR: [
        { fullName: { contains: 'Ravi.K@Example.COM', mode: 'insensitive' } },
        { customerCode: { contains: 'Ravi.K@Example.COM', mode: 'insensitive' } },
        { emailNormalized: { contains: 'ravi.k@example.com' } },
      ],
    });
  });

  it('looks a complete phone number up by equality on the indexed normalised column', () => {
    expect(customerSearchWhere('+91 98123-45678')).toEqual({ phoneNormalized: '+919812345678' });
  });

  it('matches partial numbers as digits of the phone, or as text (codes contain digits)', () => {
    const where = customerSearchWhere('45678');
    expect(where.OR).toContainEqual({ phoneNormalized: { contains: '45678' } });
    expect(where.OR).toContainEqual({ customerCode: { contains: '45678', mode: 'insensitive' } });
  });

  it('keeps short digit strings as text so codes can be found ("00012")', () => {
    expect(customerSearchWhere('00012').OR).toContainEqual({
      customerCode: { contains: '00012', mode: 'insensitive' },
    });
    expect(JSON.stringify(customerSearchWhere('00012'))).not.toContain('phoneNormalized');
  });
});
