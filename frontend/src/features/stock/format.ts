import { STOCK_UNIT_LABELS, STOCK_UNIT_SHORT, STOCK_UNITS, type StockUnit } from '@buildora/shared';

const DECIMAL = /^-?\d+(\.\d+)?$/;

const SHORT_UNIT = STOCK_UNIT_SHORT;

/**
 * A quantity as people write it: Indian grouping, up to 3 decimals, no trailing zeros
 * ("1,250", "18.5"). Strings are formatted exactly (never converted to floating point).
 */
export function formatQuantity(value: string | null | undefined, unit?: StockUnit): string {
  if (value === null || value === undefined || !DECIMAL.test(value)) return '—';
  const n = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 }).format(
    value as `${number}`,
  );
  return unit ? `${n} ${SHORT_UNIT[unit]}` : n;
}

export const unitShort = (unit: StockUnit) => SHORT_UNIT[unit];

export const unitOptions = STOCK_UNITS.map((u) => ({ value: u, label: STOCK_UNIT_LABELS[u] }));

/** "YYYY-MM-DD" today in the organization's time zone (default Asia/Kolkata). */
export function todayIso(timeZone = 'Asia/Kolkata'): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

/** Exact sum of money strings with 2 decimals ("1250.50"), in paise (no floating point). */
export function sumMoney(values: string[]): string {
  const paise = values.reduce((sum, v) => {
    const [whole = '0', frac = ''] = v.replace('-', '').split('.');
    const p = BigInt(whole) * 100n + BigInt(frac.padEnd(2, '0').slice(0, 2));
    return v.startsWith('-') ? sum - p : sum + p;
  }, 0n);
  const sign = paise < 0n ? '-' : '';
  const abs = paise < 0n ? -paise : paise;
  return `${sign}${String(abs / 100n)}.${String(abs % 100n).padStart(2, '0')}`;
}

/** "1 item", "12 items". */
export const countOf = (n: number, singular: string, plural = `${singular}s`) =>
  `${String(n)} ${n === 1 ? singular : plural}`;
