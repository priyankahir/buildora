'use client';

import {
  createColumnHelper,
  createPaginatedRowModel,
  createSortedRowModel,
  rowPaginationFeature,
  rowSortingFeature,
  tableFeatures,
  useTable,
  type CellData,
  type PaginationState,
  type ColumnDef,
  type RowData,
  type SortingState,
  type TableFeatures,
} from '@tanstack/react-table';
import { ArrowDown, ArrowUp, ChevronsUpDown } from 'lucide-react';
import { useState, type KeyboardEvent, type ReactNode } from 'react';
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { cn } from '@/lib/utils';
import { useUiPreferences } from '@/stores/ui-preferences';
import { EmptyState, ErrorState, TableSkeleton } from '../states';
import { DataTablePagination, PAGE_SIZES } from './data-table-pagination';
import { smartSortFn } from './sorting';

declare module '@tanstack/react-table' {
  // Buildora column options (alignment for amounts, fixed widths). The type
  // parameters must match the library's declaration for interface merging.
  /* eslint-disable @typescript-eslint/no-unused-vars */
  interface ColumnMeta<
    in out TFeatures extends TableFeatures,
    in out TData extends RowData,
    TValue extends CellData = CellData,
  > {
    /* eslint-enable @typescript-eslint/no-unused-vars */
    align?: 'left' | 'right' | 'center';
    headerClassName?: string;
    cellClassName?: string;
  }
}

/**
 * Features every Buildora table registers. Two modes, chosen per table:
 * - Server mode (caller passes `sorting` + `onSortingChange`): sorting is MANUAL —
 *   the server sorts, because big lists are paginated server-side.
 * - Client mode (default): the table sorts and pages the rows it was given.
 *   Use it for small, fully loaded lists (members, roles, a project's towers…).
 */
export const dataTableFeatures = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  rowPaginationFeature,
  paginatedRowModel: createPaginatedRowModel(),
});
export type DataTableFeatures = typeof dataTableFeatures;
export type DataTableColumn<TData extends RowData> = ColumnDef<DataTableFeatures, TData, unknown>;

/** Column helper bound to Buildora's table features. Define columns at module scope. */
export function dataTableColumns<TData extends RowData>() {
  return createColumnHelper<DataTableFeatures, TData>();
}

export interface DataTableError {
  message?: string;
  requestId?: string;
  onRetry?: () => void;
}

export interface DataTableClientPagination {
  /** Initial rows per page (default 10). */
  pageSize?: number;
  /** Options in the "Rows per page" selector (default 10/25/50/100). */
  pageSizes?: readonly number[];
}

export interface DataTableProps<TData extends RowData> {
  /** Accessible name of the table (visually hidden caption). */
  caption: string;
  columns: ReadonlyArray<DataTableColumn<TData>>;
  /** Keep the reference stable (module constant, state or useMemo). */
  data: TData[];
  getRowId: (row: TData) => string;
  /**
   * Controlled server-side sorting. Pass both to let the server sort; omit both and
   * the table sorts the given rows itself (client mode).
   */
  sorting?: SortingState;
  onSortingChange?: (sorting: SortingState) => void;
  /** Client mode only: sort applied on first render, e.g. [{ id: 'name', desc: false }]. */
  initialSorting?: SortingState;
  /** Set false to render a non-sortable table (e.g. a server feed with a fixed order). */
  enableSorting?: boolean;
  /**
   * Built-in client pagination (page-size selector, "Showing x–y of z", first/prev/next/last).
   * Default: on in client mode without a custom `footer`; off in server mode or when a
   * `footer` is given (the caller paginates, e.g. with <DataTablePagination> in cursor mode).
   * The bar is hidden while every row fits on the smallest page size.
   */
  pagination?: boolean | DataTableClientPagination;
  /** Plural noun for the summary line, e.g. "members" → "Showing 1–10 of 42 members". */
  itemLabel?: string;
  /** Keep the header visible while the table body scrolls (body gets a max height). */
  stickyHeader?: boolean;
  isLoading?: boolean;
  error?: DataTableError | null;
  /** Shown when there are no rows (e.g. "No units yet" + Create button). */
  emptyState?: ReactNode;
  onRowClick?: (row: TData) => void;
  toolbar?: ReactNode;
  footer?: ReactNode;
  className?: string;
}

const alignClass = { left: 'text-left', right: 'text-right', center: 'text-center' } as const;
const EMPTY_SORTING: SortingState = [];
const DEFAULT_PAGE_SIZE = 10;
/** Every column sorts with the Buildora comparator unless it sets its own sortFn. */
const DEFAULT_COLUMN = { sortFn: smartSortFn } as const;
/** Effectively "no page limit" for tables that do not paginate on the client. */
const UNPAGED_STATE: PaginationState = { pageIndex: 0, pageSize: Number.MAX_SAFE_INTEGER };

const numberFormat = new Intl.NumberFormat('en-IN');

export function DataTable<TData extends RowData>({
  caption,
  columns,
  data,
  getRowId,
  sorting,
  onSortingChange,
  initialSorting,
  enableSorting = true,
  pagination,
  itemLabel,
  stickyHeader = false,
  isLoading = false,
  error,
  emptyState,
  onRowClick,
  toolbar,
  footer,
  className,
}: DataTableProps<TData>) {
  const density = useUiPreferences((s) => s.tableDensity);
  const serverSorting = Boolean(onSortingChange);
  const currentSorting = sorting ?? EMPTY_SORTING;

  const clientPaging = pagination ?? (!serverSorting && !footer);
  const paginate = clientPaging !== false;
  const pagingOptions = typeof clientPaging === 'object' ? clientPaging : {};
  const pageSizes = pagingOptions.pageSizes ?? PAGE_SIZES;
  const initialPageSize = pagingOptions.pageSize ?? pageSizes[0] ?? DEFAULT_PAGE_SIZE;

  // Client-mode state lives here (not inside the table) so a page reset happens in the
  // same render as the change that causes it — no flash of a stale or empty page.
  const [clientSorting, setClientSorting] = useState<SortingState>(initialSorting ?? EMPTY_SORTING);
  const [paginationState, setPaginationState] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: initialPageSize,
  });
  // A different set of rows (search, filter, added/removed row) returns to page 1.
  // Compared by row ids, not array identity: a refetch that only updates values (e.g.
  // a member's status) keeps the current page, and callers that rebuild the array on
  // every render cannot cause a render loop. React's "adjust state while rendering"
  // pattern, not an effect.
  const rowsKey = paginate ? data.map(getRowId).join('\u0000') : '';
  const [prevRowsKey, setPrevRowsKey] = useState(rowsKey);
  if (prevRowsKey !== rowsKey) {
    setPrevRowsKey(rowsKey);
    if (paginationState.pageIndex !== 0) setPaginationState({ ...paginationState, pageIndex: 0 });
  }

  const activeSorting = serverSorting ? currentSorting : clientSorting;
  const tablePagination = paginate ? paginationState : UNPAGED_STATE;

  const table = useTable({
    features: dataTableFeatures,
    columns,
    data,
    getRowId: (row: TData) => getRowId(row),
    defaultColumn: DEFAULT_COLUMN,
    state: { sorting: activeSorting, pagination: tablePagination },
    onSortingChange: (updater) => {
      const next = typeof updater === 'function' ? updater(activeSorting) : updater;
      if (serverSorting) {
        onSortingChange?.(next);
      } else {
        setClientSorting(next);
        setPaginationState((p) => (p.pageIndex === 0 ? p : { ...p, pageIndex: 0 }));
      }
    },
    onPaginationChange: (updater) => {
      if (!paginate) return;
      setPaginationState(updater);
    },
    manualSorting: serverSorting,
    manualPagination: !paginate,
    autoResetPageIndex: false,
    enableSorting,
    // Ascending first for every type (TanStack defaults numbers to descending first).
    sortDescFirst: false,
    enableMultiSort: false,
  });

  const rows = table.getRowModel().rows;
  const totalRows = table.getRowCount();
  const { pageIndex, pageSize } = table.state.pagination;
  const pageCount = table.getPageCount();
  const smallestPageSize = Math.min(...pageSizes);
  const showPager = paginate && totalRows > smallestPageSize;
  const cellPadding = density === 'compact' ? 'py-1.5' : 'py-2.5';

  const onRowKeyDown = (event: KeyboardEvent<HTMLTableRowElement>, row: TData) => {
    if (event.target !== event.currentTarget) return; // keys inside a menu/button in the row
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onRowClick?.(row);
    }
  };

  let body: ReactNode;
  if (error) {
    body = (
      <ErrorState
        {...(error.message ? { message: error.message } : {})}
        requestId={error.requestId}
        {...(error.onRetry ? { onRetry: error.onRetry } : {})}
      />
    );
  } else if (isLoading && rows.length === 0) {
    body = <TableSkeleton columns={Math.min(Math.max(columns.length, 1), 6)} />;
  } else if (rows.length === 0) {
    body = emptyState ?? <EmptyState title="Nothing here yet" />;
  }

  let pager: ReactNode = null;
  if (showPager && !error) {
    const first = pageIndex * pageSize + 1;
    const last = Math.min(totalRows, (pageIndex + 1) * pageSize);
    pager = (
      <DataTablePagination
        pageSize={pageSize}
        pageSizes={pageSizes}
        onPageSizeChange={(size) => {
          table.setPagination({ pageIndex: 0, pageSize: size });
        }}
        hasPrevious={table.getCanPreviousPage()}
        hasNext={table.getCanNextPage()}
        onFirst={() => {
          table.firstPage();
        }}
        onPrevious={() => {
          table.previousPage();
        }}
        onNext={() => {
          table.nextPage();
        }}
        onLast={() => {
          table.lastPage();
        }}
        summary={
          rows.length > 0
            ? `Showing ${numberFormat.format(first)}–${numberFormat.format(last)} of ${numberFormat.format(totalRows)}${itemLabel ? ` ${itemLabel}` : ''}`
            : null
        }
        pageLabel={`Page ${numberFormat.format(Math.min(pageIndex + 1, Math.max(pageCount, 1)))} of ${numberFormat.format(Math.max(pageCount, 1))}`}
      />
    );
  }

  return (
    <div className={cn('w-full min-w-0 overflow-hidden rounded-lg border bg-card', className)}>
      {toolbar ? <div className="border-b p-3 sm:px-4">{toolbar}</div> : null}
      <div
        className={cn(
          'relative',
          stickyHeader && '[&_[data-slot=table-container]]:max-h-[min(70dvh,48rem)]',
        )}
      >
        <Table aria-busy={isLoading || undefined} className="text-[13px]">
          <TableCaption className="sr-only">{caption}</TableCaption>
          <TableHeader className={cn('bg-muted/50', stickyHeader && 'sticky top-0 z-10 bg-muted')}>
            {table.getHeaderGroups().map((group) => (
              <TableRow key={group.id} className="hover:bg-transparent">
                {group.headers.map((header) => {
                  const meta = header.column.columnDef.meta;
                  const canSort = header.column.getCanSort();
                  const sorted = header.column.getIsSorted();
                  const ariaSort = !canSort
                    ? undefined
                    : sorted === 'asc'
                      ? 'ascending'
                      : sorted === 'desc'
                        ? 'descending'
                        : 'none';
                  const SortIcon =
                    sorted === 'asc' ? ArrowUp : sorted === 'desc' ? ArrowDown : ChevronsUpDown;
                  return (
                    <TableHead
                      key={header.id}
                      aria-sort={ariaSort}
                      className={cn(
                        'h-10 px-3 text-xs font-medium text-muted-foreground first:pl-4 last:pr-4',
                        alignClass[meta?.align ?? 'left'],
                        meta?.headerClassName,
                      )}
                    >
                      {header.isPlaceholder ? null : canSort ? (
                        <button
                          type="button"
                          onClick={header.column.getToggleSortingHandler()}
                          className={cn(
                            '-mx-1.5 inline-flex items-center gap-1 rounded px-1.5 py-1 transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                            sorted && 'text-foreground',
                            meta?.align === 'right' && 'flex-row-reverse',
                          )}
                        >
                          <table.FlexRender header={header} />
                          <SortIcon
                            aria-hidden
                            className={cn(
                              'size-3.5 shrink-0',
                              sorted ? 'opacity-100' : 'opacity-50',
                            )}
                          />
                        </button>
                      ) : (
                        <table.FlexRender header={header} />
                      )}
                    </TableHead>
                  );
                })}
              </TableRow>
            ))}
          </TableHeader>
          {body ? null : (
            <TableBody className={cn(isLoading && 'opacity-60 transition-opacity')}>
              {rows.map((row) => (
                <TableRow
                  key={row.id}
                  {...(onRowClick
                    ? {
                        tabIndex: 0,
                        onClick: () => {
                          onRowClick(row.original);
                        },
                        onKeyDown: (e: KeyboardEvent<HTMLTableRowElement>) => {
                          onRowKeyDown(e, row.original);
                        },
                        className:
                          'cursor-pointer focus-visible:bg-accent focus-visible:outline-none',
                      }
                    : {})}
                >
                  {row.getAllCells().map((cell) => {
                    const meta = cell.column.columnDef.meta;
                    return (
                      <TableCell
                        key={cell.id}
                        className={cn(
                          'px-3 first:pl-4 last:pr-4',
                          cellPadding,
                          alignClass[meta?.align ?? 'left'],
                          meta?.align === 'right' && 'tabular',
                          meta?.cellClassName,
                        )}
                      >
                        <table.FlexRender cell={cell} />
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))}
            </TableBody>
          )}
        </Table>
        {body}
      </div>
      {pager ? <div className="border-t px-4 py-2.5">{pager}</div> : null}
      {footer ? <div className="border-t px-4 py-2.5">{footer}</div> : null}
    </div>
  );
}
