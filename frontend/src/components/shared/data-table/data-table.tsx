'use client';

import {
  createColumnHelper,
  rowSortingFeature,
  tableFeatures,
  useTable,
  type CellData,
  type ColumnDef,
  type RowData,
  type SortingState,
  type TableFeatures,
} from '@tanstack/react-table';
import { ArrowDown, ArrowUp, ChevronsUpDown } from 'lucide-react';
import type { KeyboardEvent, ReactNode } from 'react';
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
 * Features every Buildora table registers. Sorting is MANUAL: the server sorts,
 * because lists are paginated server-side and can hold hundreds of thousands of rows.
 */
export const dataTableFeatures = tableFeatures({ rowSortingFeature });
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

export interface DataTableProps<TData extends RowData> {
  /** Accessible name of the table (visually hidden caption). */
  caption: string;
  columns: ReadonlyArray<DataTableColumn<TData>>;
  data: TData[];
  getRowId: (row: TData) => string;
  /** Controlled server-side sorting. Omit both to render a non-sortable table. */
  sorting?: SortingState;
  onSortingChange?: (sorting: SortingState) => void;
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

export function DataTable<TData extends RowData>({
  caption,
  columns,
  data,
  getRowId,
  sorting,
  onSortingChange,
  isLoading = false,
  error,
  emptyState,
  onRowClick,
  toolbar,
  footer,
  className,
}: DataTableProps<TData>) {
  const density = useUiPreferences((s) => s.tableDensity);
  const currentSorting = sorting ?? EMPTY_SORTING;
  const sortable = Boolean(onSortingChange);

  const table = useTable({
    features: dataTableFeatures,
    columns,
    data,
    getRowId: (row: TData) => getRowId(row),
    state: { sorting: currentSorting },
    onSortingChange: (updater) => {
      onSortingChange?.(typeof updater === 'function' ? updater(currentSorting) : updater);
    },
    manualSorting: true,
    enableSorting: sortable,
  });

  const rows = table.getRowModel().rows;
  const cellPadding = density === 'compact' ? 'py-1.5' : 'py-2.5';

  const onRowKeyDown = (event: KeyboardEvent<HTMLTableRowElement>, row: TData) => {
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
    body = <TableSkeleton columns={Math.min(columns.length, 6)} />;
  } else if (rows.length === 0) {
    body = emptyState ?? <EmptyState title="Nothing here yet" />;
  }

  return (
    <div className={cn('overflow-hidden rounded-lg border bg-card', className)}>
      {toolbar ? <div className="border-b p-3">{toolbar}</div> : null}
      <div className="relative">
        <Table aria-busy={isLoading || undefined}>
          <TableCaption className="sr-only">{caption}</TableCaption>
          <TableHeader className="bg-muted/50">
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
                        'h-9 text-xs font-medium text-muted-foreground',
                        alignClass[meta?.align ?? 'left'],
                        meta?.headerClassName,
                      )}
                    >
                      {header.isPlaceholder ? null : canSort ? (
                        <button
                          type="button"
                          onClick={header.column.getToggleSortingHandler()}
                          className={cn(
                            '-mx-1 inline-flex items-center gap-1 rounded px-1 py-0.5 hover:text-foreground',
                            sorted && 'text-foreground',
                            meta?.align === 'right' && 'flex-row-reverse',
                          )}
                        >
                          <table.FlexRender header={header} />
                          <SortIcon aria-hidden className="size-3.5 opacity-70" />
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
      {footer ? <div className="border-t px-3 py-2">{footer}</div> : null}
    </div>
  );
}
