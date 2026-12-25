'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

export const PAGE_SIZES = [25, 50, 100] as const;

interface DataTablePaginationProps {
  pageSize: number;
  onPageSizeChange: (size: number) => void;
  hasPrevious: boolean;
  hasNext: boolean;
  onPrevious: () => void;
  onNext: () => void;
  /** e.g. "Showing 25 units" — exact totals are expensive on large tables. */
  summary?: string;
}

/**
 * Cursor pagination (Previous / Next), matching the API's keyset pagination
 * (docs/DATABASE_INDEXING_STRATEGY.md §3). Fast at any depth, stable under inserts.
 */
export function DataTablePagination({
  pageSize,
  onPageSizeChange,
  hasPrevious,
  hasNext,
  onPrevious,
  onNext,
  summary,
}: DataTablePaginationProps) {
  return (
    <nav
      aria-label="Pagination"
      className="flex flex-col gap-2 text-[13px] text-muted-foreground sm:flex-row sm:items-center sm:justify-between"
    >
      <span>{summary}</span>
      <div className="flex items-center gap-3">
        <div className="flex items-center gap-2">
          <span id="rows-per-page">Rows per page</span>
          <Select
            value={String(pageSize)}
            onValueChange={(v) => {
              onPageSizeChange(Number(v));
            }}
          >
            <SelectTrigger size="sm" className="w-18" aria-labelledby="rows-per-page">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PAGE_SIZES.map((size) => (
                <SelectItem key={size} value={String(size)}>
                  {size}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex items-center gap-1">
          <Button
            variant="outline"
            size="icon-sm"
            onClick={onPrevious}
            disabled={!hasPrevious}
            aria-label="Previous page"
          >
            <ChevronLeft />
          </Button>
          <Button
            variant="outline"
            size="icon-sm"
            onClick={onNext}
            disabled={!hasNext}
            aria-label="Next page"
          >
            <ChevronRight />
          </Button>
        </div>
      </div>
    </nav>
  );
}
