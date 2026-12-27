import { describe, expect, it } from 'vitest';
import { Prisma } from '../../../database/prisma.js';
import {
  addDays,
  buildSchedule,
  DiscountTooLargeError,
  priceBooking,
  todayIn,
  type PriceLineInput,
} from '../booking-pricing.js';

const D = (v: string) => new Prisma.Decimal(v);

const lines: PriceLineInput[] = [
  { componentType: 'BASE', label: 'Base price', amount: D('4500000.00'), gstRate: D('5') },
  { componentType: 'PARKING', label: 'Covered parking', amount: D('250000.00'), gstRate: D('18') },
  { componentType: 'LEGAL', label: 'Legal charges', amount: D('25000.00'), gstRate: D('0') },
];

describe('priceBooking', () => {
  it('discounts the base price only and computes GST per line on the discounted amount', () => {
    const p = priceBooking(lines, D('100000'));
    expect(p.components.map((c) => c.discountAmount.toFixed(2))).toEqual([
      '100000.00',
      '0.00',
      '0.00',
    ]);
    // 5% of 4,400,000 = 220,000; 18% of 250,000 = 45,000; 0 on legal.
    expect(p.components.map((c) => c.gstAmount.toFixed(2))).toEqual([
      '220000.00',
      '45000.00',
      '0.00',
    ]);
    expect(p.listPrice.toFixed(2)).toBe('4775000.00');
    expect(p.netPrice.toFixed(2)).toBe('4675000.00');
    expect(p.gstAmount.toFixed(2)).toBe('265000.00');
    expect(p.agreementValue.toFixed(2)).toBe('4940000.00');
    expect(p.netBasePrice.toFixed(2)).toBe('4400000.00');
    expect(p.components.map((c) => c.sortOrder)).toEqual([1, 2, 3]);
  });

  it('rounds GST half-up to paise per line', () => {
    const p = priceBooking(
      [{ componentType: 'BASE', label: 'Base', amount: D('100.10'), gstRate: D('5') }],
      D('0'),
    );
    // 5% of 100.10 = 5.005 → 5.01
    expect(p.gstAmount.toFixed(2)).toBe('5.01');
    expect(p.agreementValue.toFixed(2)).toBe('105.11');
  });

  it('rejects a discount larger than the base price (or negative)', () => {
    expect(() => priceBooking(lines, D('4500000.01'))).toThrow(DiscountTooLargeError);
    expect(() => priceBooking(lines, D('-1'))).toThrow(DiscountTooLargeError);
    expect(priceBooking(lines, D('4500000')).netBasePrice.toFixed(2)).toBe('0.00');
  });

  it('needs a base line', () => {
    expect(() => priceBooking(lines.slice(1), D('0'))).toThrow();
  });
});

describe('buildSchedule', () => {
  const thirds = [
    { label: 'Booking', percentage: D('33.3333'), trigger: 'ON_BOOKING' as const, daysAfter: null },
    {
      label: '30 days',
      percentage: D('33.3333'),
      trigger: 'DAYS_AFTER_BOOKING' as const,
      daysAfter: 30,
    },
    { label: 'Slab', percentage: D('33.3334'), trigger: 'ON_STAGE' as const, daysAfter: null },
  ];

  it('adds up exactly to the net price and GST with awkward percentages', () => {
    const price = { netPrice: D('1000000.01'), gstAmount: D('50000.03') };
    const rows = buildSchedule(thirds, price, '2027-01-31');
    const amount = rows.reduce((s, r) => s.plus(r.amount), D('0'));
    const gst = rows.reduce((s, r) => s.plus(r.gstAmount), D('0'));
    expect(amount.toFixed(2)).toBe('1000000.01');
    expect(gst.toFixed(2)).toBe('50000.03');
    expect(rows.every((r) => r.amount.decimalPlaces() <= 2 && !r.amount.isNegative())).toBe(true);
    expect(rows[0]?.amount.toFixed(2)).toBe('333333.00');
  });

  it('dates instalments from the booking day; stages have no date', () => {
    const rows = buildSchedule(thirds, { netPrice: D('300'), gstAmount: D('0') }, '2027-01-31');
    expect(rows.map((r) => r.dueDate)).toEqual(['2027-01-31', '2027-03-02', null]);
    expect(rows.map((r) => r.daysAfter)).toEqual([null, 30, null]);
    expect(rows.map((r) => r.sortOrder)).toEqual([1, 2, 3]);
  });

  it('refuses plans that do not total 100', () => {
    expect(() =>
      buildSchedule(thirds.slice(0, 2), { netPrice: D('1'), gstAmount: D('0') }, '2027-01-01'),
    ).toThrow();
  });
});

describe('dates', () => {
  it('addDays crosses month and year ends and leap days', () => {
    expect(addDays('2027-01-31', 1)).toBe('2027-02-01');
    expect(addDays('2027-12-31', 1)).toBe('2028-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2027-05-10', 0)).toBe('2027-05-10');
  });

  it('todayIn uses the organization time zone', () => {
    const instant = new Date('2027-03-31T20:00:00Z'); // 01:30 on 1 April in India
    expect(todayIn('Asia/Kolkata', instant)).toBe('2027-04-01');
    expect(todayIn('UTC', instant)).toBe('2027-03-31');
  });
});
