import { constructSortFn } from '@tanstack/react-table';

/*
 * Client-side sorting for Buildora tables (used when the caller does not sort on the
 * server). One comparator handles the value shapes our DTOs actually contain:
 *   - numbers and numeric strings (money arrives as Decimal strings like "1250000.50")
 *   - ISO date strings ("2026-12-25T10:00:00.000Z") and Date objects
 *   - arrays (joined, e.g. a member's roles)
 *   - booleans
 *   - everything else as text: locale-aware, case-insensitive, "A-2" before "A-10"
 * Empty values (null, undefined, "", []) always sort last, whatever the direction.
 */

const NUMERIC = /^-?\d+(\.\d+)?$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

type Comparable =
  { kind: 'empty' } | { kind: 'number'; value: number } | { kind: 'text'; value: string };

export function toComparable(value: unknown): Comparable {
  if (value === null || value === undefined) return { kind: 'empty' };
  if (typeof value === 'number') {
    return Number.isNaN(value) ? { kind: 'empty' } : { kind: 'number', value };
  }
  if (typeof value === 'bigint') return { kind: 'number', value: Number(value) };
  if (typeof value === 'boolean') return { kind: 'number', value: value ? 1 : 0 };
  if (value instanceof Date) {
    const time = value.getTime();
    return Number.isNaN(time) ? { kind: 'empty' } : { kind: 'number', value: time };
  }
  if (Array.isArray(value)) {
    const joined = value
      .map((v) => (v === null || v === undefined ? '' : String(v)))
      .filter(Boolean)
      .join(', ');
    return joined ? { kind: 'text', value: joined } : { kind: 'empty' };
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '') return { kind: 'empty' };
    if (NUMERIC.test(trimmed)) return { kind: 'number', value: Number(trimmed) };
    if (ISO_DATE.test(trimmed)) {
      const time = Date.parse(trimmed);
      if (!Number.isNaN(time)) return { kind: 'number', value: time };
    }
    return { kind: 'text', value: trimmed };
  }
  if (typeof value === 'object' && 'toString' in value) {
    // e.g. Prisma.Decimal-like objects or anything with a meaningful toString.
    return toComparable(String(value));
  }
  return { kind: 'empty' };
}

/** Ascending comparison of two raw cell values (empty last). */
export function compareValues(a: unknown, b: unknown): number {
  const left = toComparable(a);
  const right = toComparable(b);
  if (left.kind === 'empty' || right.kind === 'empty') {
    if (left.kind === right.kind) return 0;
    return left.kind === 'empty' ? 1 : -1;
  }
  if (left.kind === 'number' && right.kind === 'number') {
    return left.value === right.value ? 0 : left.value < right.value ? -1 : 1;
  }
  return collator.compare(String(left.value), String(right.value));
}

function isEmpty(value: unknown): boolean {
  return toComparable(value).kind === 'empty';
}

/**
 * Default sortFn for every Buildora column. TanStack reverses the result for
 * descending order, so empty values are flipped back here to stay at the bottom.
 */
export const smartSortFn = constructSortFn({
  sort: (a: unknown, b: unknown, rowA, _rowB, columnId) => {
    const emptyA = isEmpty(a);
    const emptyB = isEmpty(b);
    if (emptyA || emptyB) {
      if (emptyA === emptyB) return 0;
      const column = rowA.table.getColumn(columnId) as
        { getIsSorted?: () => false | 'asc' | 'desc' } | undefined;
      const desc = column?.getIsSorted?.() === 'desc';
      const emptyLast = emptyA ? 1 : -1;
      return desc ? -emptyLast : emptyLast;
    }
    return compareValues(a, b);
  },
});
