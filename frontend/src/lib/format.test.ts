import { describe, expect, it } from 'vitest';
import { formatArea, formatDate, formatMoney, formatNumber, humanize, initials } from './format';

describe('formatMoney', () => {
  it('uses Indian digit grouping and the rupee sign', () => {
    expect(formatMoney('1250000.00')).toBe('₹12,50,000.00');
    expect(formatMoney('48250000')).toBe('₹4,82,50,000.00');
  });

  it('formats decimal strings exactly (no floating-point drift)', () => {
    // 9007199254740993 is beyond float precision (it would print …992): strings stay exact.
    expect(formatMoney('9007199254740993.10')).toBe('₹9,00,71,99,25,47,40,993.10');
  });

  it('renders a dash for missing or malformed amounts', () => {
    expect(formatMoney(null)).toBe('—');
    expect(formatMoney('')).toBe('—');
    expect(formatMoney('12abc')).toBe('—');
  });

  it('supports compact notation for dashboards', () => {
    expect(formatMoney('48250000', 'INR', { compact: true })).toMatch(/₹4\.83?\s?Cr/);
  });
});

describe('other formatters', () => {
  it('formats numbers, areas and dates', () => {
    expect(formatNumber('1050')).toBe('1,050');
    expect(formatArea('1050')).toBe('1,050 sq ft');
    expect(formatDate('2026-12-25T20:00:00Z')).toBe('26 Dec 2026'); // IST is UTC+5:30
    expect(formatDate('not a date')).toBe('—');
  });

  it('humanizes statuses and builds initials', () => {
    expect(humanize('ON_HOLD')).toBe('On hold');
    expect(initials('Priya  Shah')).toBe('PS');
    expect(initials('Sunrise')).toBe('S');
  });
});
