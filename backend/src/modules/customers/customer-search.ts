import { normalizePhone } from '@buildora/shared';
import type { Prisma } from '../../database/prisma.js';

/** Characters people type in phone numbers: digits, spaces, + ( ) . - */
const PHONE_LIKE = /^\+?[\d\s().-]+$/;

/**
 * A query needs at least this many significant digits to be searched as a phone number;
 * shorter ones stay text ("12" or "00012" finds CUS-00012 by its code).
 */
export const MIN_PHONE_SEARCH_DIGITS = 4;

/**
 * How a phone-like query is matched against `phone_normalized` (E.164):
 * - `exact`: a complete number, compared by equality (uses the
 *   (organization_id, phone_normalized) index);
 * - `digits`: a partial number, matched as a substring of the normalised phone.
 * Returns null when the query is not a phone number.
 */
export function phoneSearch(q: string): { kind: 'exact' | 'digits'; value: string } | null {
  if (!PHONE_LIKE.test(q)) return null;
  // Leading zeros are dialling prefixes ("0" trunk, "00" international) and are never
  // part of the stored number.
  const digits = q.replace(/\D/g, '').replace(/^0+/, '');
  if (digits.length < MIN_PHONE_SEARCH_DIGITS) return null;
  const full = normalizePhone(q);
  // Indian numbers (the default) are complete with 10 national digits (+91 + 10). For
  // other countries completeness is unknowable, so only numbers typed with their
  // country code and at least 10 digits count as complete. Anything else is treated as
  // partial, which keeps search-as-you-type matching on every keystroke.
  const international = q.startsWith('+') || q.startsWith('00');
  if (full !== null) {
    const complete = full.startsWith('+91')
      ? full.length === 13
      : international && full.length >= 11;
    if (complete) return { kind: 'exact', value: full };
  }
  return { kind: 'digits', value: digits };
}

/**
 * Prisma filter for the customers list search (`q`):
 * - text: name, customer code or email contains `q` (case-insensitive);
 * - a complete phone number in any usual format ("98123 45678", "+91-98123-45678",
 *   "098123 45678") → the customer with that normalised phone (index lookup);
 * - a partial number → normalised phone contains its digits, or the text match (codes
 *   and emails contain digits too).
 */
export function customerSearchWhere(q: string): Prisma.CustomerWhereInput {
  const text: Prisma.CustomerWhereInput[] = [
    { fullName: { contains: q, mode: 'insensitive' } },
    { customerCode: { contains: q, mode: 'insensitive' } },
    // email_normalized is already lower-cased: a plain LIKE is enough.
    { emailNormalized: { contains: q.toLowerCase() } },
  ];
  const phone = phoneSearch(q);
  if (!phone) return { OR: text };
  if (phone.kind === 'exact') return { phoneNormalized: phone.value };
  return { OR: [...text, { phoneNormalized: { contains: phone.value } }] };
}
