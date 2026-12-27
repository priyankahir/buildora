import { describe, expect, it } from 'vitest';
import { formatBudget, telHref, whatsappHref } from '../format';
import { addDays, dueState, isoToZonedLocal, zonedDay, zonedLocalToIso } from '../time';

const IST = 'Asia/Kolkata';

describe('organization time zone helpers', () => {
  it('reads a typed date-time in the organization time zone', () => {
    expect(zonedLocalToIso('2026-12-27T10:30', IST)).toBe('2026-12-27T05:00:00.000Z');
    expect(zonedLocalToIso('2026-12-27T10:30', 'UTC')).toBe('2026-12-27T10:30:00.000Z');
    expect(zonedLocalToIso('not a date', IST)).toBeNull();
  });

  it('shows an instant as the wall-clock time of the organization', () => {
    expect(isoToZonedLocal('2026-12-27T05:00:00.000Z', IST)).toBe('2026-12-27T10:30');
    expect(isoToZonedLocal('2026-12-26T20:00:00.000Z', IST)).toBe('2026-12-27T01:30');
    expect(isoToZonedLocal(null, IST)).toBe('');
  });

  it('round-trips across a daylight-saving change', () => {
    // New York moves clocks forward on 8 Mar 2026 at 02:00.
    const iso = zonedLocalToIso('2026-03-08T09:15', 'America/New_York');
    expect(iso).toBe('2026-03-08T13:15:00.000Z');
    expect(isoToZonedLocal(iso, 'America/New_York')).toBe('2026-03-08T09:15');
  });

  it('decides overdue / today / upcoming by the organization’s calendar day', () => {
    const now = Date.parse('2026-12-26T12:00:00.000Z'); // 17:30 IST
    expect(dueState('2026-12-26T11:00:00.000Z', now, IST)).toBe('overdue');
    expect(dueState('2026-12-26T17:00:00.000Z', now, IST)).toBe('today'); // 22:30 IST
    expect(dueState('2026-12-26T19:00:00.000Z', now, IST)).toBe('upcoming'); // 00:30 IST next day
    expect(zonedDay(now, IST)).toBe('2026-12-26');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });
});

describe('lead formatting', () => {
  it('formats budgets in rupees', () => {
    expect(formatBudget({ budgetMin: '4000000.00', budgetMax: '5500000.00' })).toBe(
      '₹40,00,000.00 – ₹55,00,000.00',
    );
    expect(formatBudget({ budgetMin: null, budgetMax: '5500000.00' })).toBe('Up to ₹55,00,000.00');
    expect(formatBudget({ budgetMin: '4000000', budgetMax: null })).toBe('From ₹40,00,000.00');
    expect(formatBudget({ budgetMin: null, budgetMax: null })).toBe('—');
  });

  it('builds call and WhatsApp links from Indian and international numbers', () => {
    expect(telHref('98123 45678')).toBe('tel:+919812345678');
    expect(whatsappHref('098123-45678')).toBe('https://wa.me/919812345678');
    expect(whatsappHref('+971 50 123 4567')).toBe('https://wa.me/971501234567');
    expect(telHref('123')).toBeNull();
  });
});
