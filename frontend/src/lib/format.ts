/**
 * Display formatting (docs/DESIGN_SYSTEM.md §3). Indian conventions by default:
 * lakh/crore digit grouping (12,50,000), ₹, DD MMM YYYY dates in Asia/Kolkata.
 *
 * Money arrives from the API as a decimal STRING ("1250000.00"). Intl.NumberFormat
 * formats decimal strings exactly, so amounts are never converted to floating point.
 */
const DEFAULT_LOCALE = 'en-IN';
const DEFAULT_TIME_ZONE = 'Asia/Kolkata';

/** Intl accepts numeric strings at runtime (ES2023); its TS signature lags behind. */
type DecimalInput = number | bigint | `${number}`;

const DECIMAL = /^-?\d+(\.\d+)?$/;

export function formatMoney(
  amount: string | number | null | undefined,
  currency = 'INR',
  options: { locale?: string; compact?: boolean } = {},
): string {
  if (amount === null || amount === undefined || amount === '') return '—';
  if (typeof amount === 'string' && !DECIMAL.test(amount)) return '—';
  const formatter = new Intl.NumberFormat(options.locale ?? DEFAULT_LOCALE, {
    style: 'currency',
    currency,
    ...(options.compact
      ? { notation: 'compact', maximumFractionDigits: 2 }
      : { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
  });
  return formatter.format(amount as DecimalInput);
}

export function formatNumber(
  value: string | number | null | undefined,
  fractionDigits = 0,
): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'string' && !DECIMAL.test(value)) return '—';
  return new Intl.NumberFormat(DEFAULT_LOCALE, {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  }).format(value as DecimalInput);
}

export function formatArea(value: string | number | null | undefined, unit = 'sq ft'): string {
  const n = formatNumber(value, 0);
  return n === '—' ? n : `${n} ${unit}`;
}

export function formatDate(
  iso: string | null | undefined,
  options: { timeZone?: string; withTime?: boolean } = {},
): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(DEFAULT_LOCALE, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    ...(options.withTime ? { hour: '2-digit', minute: '2-digit' } : {}),
    timeZone: options.timeZone ?? DEFAULT_TIME_ZONE,
  }).format(date);
}

/** Time of day, e.g. "3:40 pm" (organization time zone by default). */
export function formatTime(
  iso: string | null | undefined,
  options: { timeZone?: string } = {},
): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(DEFAULT_LOCALE, {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: options.timeZone ?? DEFAULT_TIME_ZONE,
  }).format(date);
}

/** "ON_HOLD" → "On hold" */
export function humanize(value: string): string {
  const words = value.replaceAll('_', ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Initials for avatars: "Priya Shah" → "PS". */
export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}
