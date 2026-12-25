import * as yup from 'yup';
import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  uuidString,
  type CursorPageMeta,
} from '@buildora/shared';

/**
 * Keyset pagination on time-ordered UUIDv7 ids: `cursor` is the last id of the
 * previous page. Stable under inserts and fast at any depth (no OFFSET).
 */
export const cursorQuerySchema = yup.object({
  pageSize: yup.number().integer().min(1).max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
  cursor: uuidString().optional(),
});

export type CursorQuery = yup.InferType<typeof cursorQuerySchema>;

/** Prisma args: fetch one extra row to know whether another page exists. */
export function cursorArgs(query: CursorQuery) {
  return {
    take: query.pageSize + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    orderBy: { id: 'asc' as const },
  };
}

export function toCursorPage<T extends { id: string }>(
  rows: T[],
  query: CursorQuery,
): { items: T[]; meta: CursorPageMeta } {
  const hasMore = rows.length > query.pageSize;
  const items = hasMore ? rows.slice(0, query.pageSize) : rows;
  return {
    items,
    meta: {
      pageSize: query.pageSize,
      hasMore,
      nextCursor: hasMore ? (items.at(-1)?.id ?? null) : null,
    },
  };
}
