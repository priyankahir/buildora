import { moneyToPaise } from '@buildora/shared';

/** 125050 → "1250.50" (exact; no floating point). */
export function paiseToAmount(paise: number): string {
  const sign = paise < 0 ? '-' : '';
  const abs = Math.abs(paise);
  return `${sign}${String(Math.floor(abs / 100))}.${String(abs % 100).padStart(2, '0')}`;
}

/** Sum decimal strings exactly ("1.10" + "2.20" = "3.30"). */
export function sumAmounts(values: (string | null | undefined)[]): string {
  return paiseToAmount(values.reduce((sum, v) => sum + moneyToPaise(v), 0));
}

/** A typed amount that parses as rupees with at most two decimals, else null. */
export function parseAmount(value: string | null | undefined): number | null {
  const text = (value ?? '').trim().replace(/,/g, '');
  if (!/^\d{1,16}(\.\d{1,2})?$/.test(text)) return null;
  return moneyToPaise(text);
}

/** Today's date (YYYY-MM-DD) in a time zone. */
export function todayIn(timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}
