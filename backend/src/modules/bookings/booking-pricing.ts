import type { PlanTrigger, PriceComponentType } from '@buildora/shared';
import { Prisma } from '../../database/prisma.js';

/**
 * Booking price and payment schedule (pure functions, exact decimals).
 *
 * - The price is the unit's base price plus its extra charges, each with its own GST
 *   rate. A discount reduces the BASE PRICE only (charges such as parking or legal fees
 *   are pass-through amounts), and GST is computed on the discounted amount.
 * - GST and instalment shares are rounded half-up to paise per line; the LAST instalment
 *   absorbs the rounding difference, so the schedule always adds up to the agreement
 *   value exactly.
 */

type Decimal = Prisma.Decimal;
const D = (v: string | number | Prisma.Decimal) => new Prisma.Decimal(v);
const ZERO = D(0);
const HUNDRED = D(100);
const paise = (v: Decimal) => v.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

export interface PriceLineInput {
  componentType: PriceComponentType;
  label: string;
  amount: Decimal;
  gstRate: Decimal;
}

export interface PricedLine extends PriceLineInput {
  discountAmount: Decimal;
  gstAmount: Decimal;
  sortOrder: number;
}

export interface BookingPrice {
  components: PricedLine[];
  /** Base + charges, before discount and GST. */
  listPrice: Decimal;
  discountAmount: Decimal;
  /** list − discount (the price before GST). */
  netPrice: Decimal;
  gstAmount: Decimal;
  /** net + GST. */
  agreementValue: Decimal;
  /** The discounted base price (compared with the unit's internal floor price). */
  netBasePrice: Decimal;
}

export class DiscountTooLargeError extends Error {
  constructor() {
    super('The discount cannot exceed the base price.');
  }
}

/** Price the lines (base first). Throws DiscountTooLargeError when discount > base. */
export function priceBooking(lines: PriceLineInput[], discount: Decimal): BookingPrice {
  const base = lines.find((l) => l.componentType === 'BASE');
  if (!base) throw new Error('priceBooking: a BASE line is required');
  if (discount.isNegative() || discount.greaterThan(base.amount)) throw new DiscountTooLargeError();

  const components = lines.map((line, index) => {
    const discountAmount = line === base ? discount : ZERO;
    const taxable = line.amount.minus(discountAmount);
    return {
      ...line,
      discountAmount,
      gstAmount: paise(taxable.times(line.gstRate).dividedBy(HUNDRED)),
      sortOrder: index + 1,
    };
  });
  const listPrice = components.reduce((sum, c) => sum.plus(c.amount), ZERO);
  const gstAmount = components.reduce((sum, c) => sum.plus(c.gstAmount), ZERO);
  const netPrice = listPrice.minus(discount);
  return {
    components,
    listPrice,
    discountAmount: discount,
    netPrice,
    gstAmount,
    agreementValue: netPrice.plus(gstAmount),
    netBasePrice: base.amount.minus(discount),
  };
}

export interface PlanMilestoneInput {
  label: string;
  percentage: Decimal;
  trigger: PlanTrigger;
  daysAfter: number | null;
}

export interface ScheduleRow {
  sortOrder: number;
  label: string;
  percentage: Decimal;
  trigger: PlanTrigger;
  daysAfter: number | null;
  /** YYYY-MM-DD, or null until the stage is reached. */
  dueDate: string | null;
  amount: Decimal;
  gstAmount: Decimal;
}

/** "2027-01-31" + 30 days → "2027-03-02" (calendar arithmetic in UTC, no time zone). */
export function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Today's calendar date in a time zone ("YYYY-MM-DD"). */
export function todayIn(timeZone: string, now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/**
 * Instalments from a plan whose percentages total 100 (validated when the plan is
 * saved). Due dates count from `bookingDate` (the confirmation day, org time zone).
 */
export function buildSchedule(
  milestones: PlanMilestoneInput[],
  price: Pick<BookingPrice, 'netPrice' | 'gstAmount'>,
  bookingDate: string,
): ScheduleRow[] {
  const total = milestones.reduce((sum, m) => sum.plus(m.percentage), ZERO);
  if (!total.equals(HUNDRED)) throw new Error('buildSchedule: percentages must total 100');
  let amountLeft = price.netPrice;
  let gstLeft = price.gstAmount;
  return milestones.map((m, index) => {
    const last = index === milestones.length - 1;
    const amount = last ? amountLeft : paise(price.netPrice.times(m.percentage).dividedBy(HUNDRED));
    const gstAmount = last
      ? gstLeft
      : paise(price.gstAmount.times(m.percentage).dividedBy(HUNDRED));
    amountLeft = amountLeft.minus(amount);
    gstLeft = gstLeft.minus(gstAmount);
    return {
      sortOrder: index + 1,
      label: m.label,
      percentage: m.percentage,
      trigger: m.trigger,
      daysAfter: m.trigger === 'DAYS_AFTER_BOOKING' ? m.daysAfter : null,
      dueDate:
        m.trigger === 'ON_BOOKING'
          ? bookingDate
          : m.trigger === 'DAYS_AFTER_BOOKING'
            ? addDays(bookingDate, m.daysAfter ?? 0)
            : null,
      amount,
      gstAmount,
    };
  });
}
