'use client';

import { useState } from 'react';
import type { InfiniteData, UseInfiniteQueryResult } from '@tanstack/react-query';
import type { CursorPageMeta } from '@buildora/shared';

type Page<T> = { data: T[]; meta: CursorPageMeta };

/**
 * Page-by-page navigation over a cursor list (same behaviour as the bookings list):
 * pages already loaded are revisited from cache; "next" fetches only when needed.
 */
export function useCursorPager<T>(
  query: UseInfiniteQueryResult<InfiniteData<Page<T>, unknown>>,
  empty: T[],
) {
  const [pageIndex, setPageIndex] = useState(0);
  const pages = query.data?.pages;
  const loaded = pages?.length ?? 0;
  const current = Math.min(pageIndex, Math.max(loaded - 1, 0));
  const rows = pages?.[current]?.data ?? empty;
  const firstRow = (pages?.slice(0, current) ?? []).reduce((n, p) => n + p.data.length, 0) + 1;
  const hasNext = current + 1 < loaded || Boolean(query.hasNextPage);

  const next = async () => {
    if (current + 1 < loaded) {
      setPageIndex(current + 1);
      return;
    }
    const result = await query.fetchNextPage();
    if (!result.isError && (result.data?.pages.length ?? 0) > current + 1) {
      setPageIndex(current + 1);
    }
  };

  return {
    rows,
    current,
    firstRow,
    hasNext,
    hasPrevious: current > 0,
    next,
    previous: () => {
      setPageIndex(Math.max(current - 1, 0));
    },
    reset: () => {
      setPageIndex(0);
    },
  };
}
