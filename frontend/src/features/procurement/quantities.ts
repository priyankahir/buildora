import type { PurchaseRequestLineDto } from '@buildora/shared';

/** A quantity string ("12.5", "40.000") in thousandths, exactly (no floating point). */
function milli(v: string): bigint {
  const negative = v.startsWith('-');
  const [whole = '0', frac = ''] = v.replace('-', '').split('.');
  const m = BigInt(whole || '0') * 1000n + BigInt(frac.padEnd(3, '0').slice(0, 3));
  return negative ? -m : m;
}

function fromMilli(m: bigint): string {
  const sign = m < 0n ? '-' : '';
  const abs = m < 0n ? -m : m;
  const frac = String(abs % 1000n)
    .padStart(3, '0')
    .replace(/0+$/, '');
  return `${sign}${String(abs / 1000n)}${frac ? `.${frac}` : ''}`;
}

/** a − b, never below zero, written without trailing zeros ("40", "2.5"). */
export function subtractQuantity(a: string, b: string): string {
  const d = milli(a) - milli(b);
  return fromMilli(d > 0n ? d : 0n);
}

/** What is still to be ordered on a request line. */
export const remainingToOrder = (l: Pick<PurchaseRequestLineDto, 'quantity' | 'orderedQuantity'>) =>
  subtractQuantity(l.quantity, l.orderedQuantity);

/** a > b for quantity strings. */
export const quantityGreater = (a: string, b: string) => milli(a) > milli(b);

/** Compare two non-negative decimal strings exactly (up to 4 decimals): -1, 0 or 1. */
export function compareDecimal(a: string, b: string): number {
  const scaled = (v: string) => {
    const [whole = '0', frac = ''] = v.split('.');
    return BigInt(whole || '0') * 10000n + BigInt(frac.padEnd(4, '0').slice(0, 4));
  };
  const d = scaled(a) - scaled(b);
  return d < 0n ? -1 : d > 0n ? 1 : 0;
}

/** A stored decimal ("388.0000", "12.5000") written for an input, without trailing zeros. */
export function trimDecimal(v: string): string {
  return v.includes('.') ? v.replace(/\.?0+$/, '') : v;
}
