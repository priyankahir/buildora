'use client';

import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Loader2 } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';

/** Page sizes offered by the "Rows per page" selector. */
export const PAGE_SIZES = [10, 25, 50, 100] as const;

export interface DataTablePaginationProps {
  /** Current page size. Omit (with onPageSizeChange) to hide the "Rows per page" selector. */
  pageSize?: number;
  onPageSizeChange?: (size: number) => void;
  /** Sizes offered in the selector (default PAGE_SIZES). */
  pageSizes?: readonly number[];
  hasPrevious: boolean;
  hasNext: boolean;
  onPrevious: () => void;
  onNext: () => void;
  /** Page-number mode only: jump to the first / last page (buttons shown when provided). */
  onFirst?: () => void;
  onLast?: () => void;
  /** e.g. "Showing 1–25 of 140" or "25 units" — exact totals are expensive on large tables. */
  summary?: ReactNode;
  /** e.g. "Page 2 of 6" or "Page 2" (cursor mode). */
  pageLabel?: string;
  /** A page is being fetched: disables navigation and shows a spinner on Next. */
  isLoading?: boolean;
  className?: string;
}

/**
 * Pagination bar for every table.
 * - Cursor mode (server keyset pagination, docs/DATABASE_INDEXING_STRATEGY.md §3):
 *   Previous / Next only — fast at any depth, stable under inserts.
 * - Page-number mode (client pagination inside <DataTable>): also First / Last.
 * Stacks on mobile; all buttons are keyboard operable and labelled.
 */
export function DataTablePagination({
  pageSize,
  onPageSizeChange,
  pageSizes = PAGE_SIZES,
  hasPrevious,
  hasNext,
  onPrevious,
  onNext,
  onFirst,
  onLast,
  summary,
  pageLabel,
  isLoading = false,
  className,
}: DataTablePaginationProps) {
  const labelId = useId();
  const sizes =
    pageSize !== undefined && !pageSizes.includes(pageSize)
      ? [...pageSizes, pageSize].sort((a, b) => a - b)
      : pageSizes;

  return (
    <nav
      aria-label="Pagination"
      className={cn(
        'flex flex-col gap-3 text-[13px] text-muted-foreground sm:flex-row sm:items-center sm:justify-between',
        className,
      )}
    >
      <div aria-live="polite" className="min-h-5">
        {summary}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 sm:justify-end">
        {pageSize !== undefined && onPageSizeChange ? (
          <div className="flex items-center gap-2">
            <span id={labelId} className="whitespace-nowrap">
              Rows per page
            </span>
            <Select
              value={String(pageSize)}
              onValueChange={(v) => {
                onPageSizeChange(Number(v));
              }}
            >
              <SelectTrigger size="sm" className="w-18" aria-labelledby={labelId}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {sizes.map((size) => (
                  <SelectItem key={size} value={String(size)}>
                    {size}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : null}
        <div className="flex items-center gap-1">
          {pageLabel ? (
            <span className="mr-2 whitespace-nowrap text-foreground tabular">{pageLabel}</span>
          ) : null}
          {onFirst ? (
            <Button
              variant="outline"
              size="icon-sm"
              onClick={onFirst}
              disabled={!hasPrevious || isLoading}
              aria-label="First page"
              className="hidden sm:inline-flex"
            >
              <ChevronsLeft />
            </Button>
          ) : null}
          <Button
            variant="outline"
            size="icon-sm"
            onClick={onPrevious}
            disabled={!hasPrevious || isLoading}
            aria-label="Previous page"
          >
            <ChevronLeft />
          </Button>
          <Button
            variant="outline"
            size="icon-sm"
            onClick={onNext}
            disabled={!hasNext || isLoading}
            aria-label="Next page"
          >
            {isLoading ? <Loader2 className="animate-spin" aria-hidden /> : <ChevronRight />}
          </Button>
          {onLast ? (
            <Button
              variant="outline"
              size="icon-sm"
              onClick={onLast}
              disabled={!hasNext || isLoading}
              aria-label="Last page"
              className="hidden sm:inline-flex"
            >
              <ChevronsRight />
            </Button>
          ) : null}
        </div>
      </div>
    </nav>
  );
}

export interface DataTableLoadMoreProps {
  hasMore: boolean;
  onLoadMore: () => void;
  isLoading?: boolean;
  /** e.g. "Showing 50 entries". */
  summary?: ReactNode;
  label?: string;
  className?: string;
}

/** Cursor "Load more" footer: appends the next server page below the loaded rows. */
export function DataTableLoadMore({
  hasMore,
  onLoadMore,
  isLoading = false,
  summary,
  label = 'Load more',
  className,
}: DataTableLoadMoreProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-center gap-2 text-[13px] text-muted-foreground sm:flex-row sm:justify-between',
        className,
      )}
    >
      <div aria-live="polite">{summary}</div>
      {hasMore ? (
        <Button variant="outline" size="sm" onClick={onLoadMore} disabled={isLoading}>
          {isLoading ? <Loader2 className="animate-spin" aria-hidden /> : null}
          {label}
        </Button>
      ) : null}
    </div>
  );
}
