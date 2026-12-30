'use client';

import { ArrowLeft, History, SearchX } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { STOCK_LABELS, type StockLedgerEntryDto, type StockUnit } from '@buildora/shared';
import { workspaceHref } from '@/components/layout/navigation';
import { DataTable, dataTableColumns } from '@/components/shared/data-table/data-table';
import { DataTableLoadMore } from '@/components/shared/data-table/data-table-pagination';
import { DataTableToolbar } from '@/components/shared/data-table/data-table-toolbar';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState, ErrorState } from '@/components/shared/states';
import { StatCard } from '@/components/shared/stat-card';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ArchivedBadge } from '@/features/customers/customer-badges';
import { errorCode, errorText } from '@/features/customers/errors';
import { useCan, useWorkspace } from '@/features/workspace/workspace-context';
import { formatDate, formatMoney } from '@/lib/format';
import { useItem, useLedger, useWarehouses } from './api';
import { countOf, formatQuantity } from './format';

const ALL = '__all__';

function ledgerColumns(unit: StockUnit, slug: string) {
  const h = dataTableColumns<StockLedgerEntryDto>();
  return h.columns([
    h.display({
      id: 'when',
      header: 'When',
      cell: ({ row }) => (
        <span className="whitespace-nowrap">
          {formatDate(row.original.createdAt, { withTime: true })}
        </span>
      ),
    }),
    h.display({
      id: 'type',
      header: 'Movement',
      cell: ({ row }) => (
        <span className="flex flex-col">
          <span>{STOCK_LABELS.transactionType[row.original.type]}</span>
          <Link
            href={workspaceHref(slug, `/inventory/movements/${row.original.document.id}`)}
            className="font-mono text-xs text-muted-foreground hover:text-primary hover:underline"
          >
            {row.original.document.documentNumber}
          </Link>
        </span>
      ),
    }),
    h.display({
      id: 'warehouse',
      header: 'Warehouse',
      cell: ({ row }) => row.original.warehouse.code,
    }),
    h.display({
      id: 'project',
      header: 'Project',
      cell: ({ row }) =>
        row.original.project?.name ?? <span className="text-muted-foreground">—</span>,
      meta: { headerClassName: 'hidden md:table-cell', cellClassName: 'hidden md:table-cell' },
    }),
    h.display({
      id: 'quantity',
      header: 'In / out',
      cell: ({ row }) => {
        const q = row.original.quantity;
        const out = q.startsWith('-');
        return (
          <span className={out ? 'tabular text-danger-text' : 'tabular text-success-text'}>
            {out ? '−' : '+'}
            {formatQuantity(out ? q.slice(1) : q, unit)}
          </span>
        );
      },
      meta: { align: 'right' },
    }),
    h.display({
      id: 'value',
      header: 'Value',
      cell: ({ row }) => <span className="tabular">{formatMoney(row.original.value)}</span>,
      meta: {
        align: 'right',
        headerClassName: 'hidden md:table-cell',
        cellClassName: 'hidden md:table-cell',
      },
    }),
    h.display({
      id: 'balance',
      header: 'Balance after',
      cell: ({ row }) => (
        <span className="tabular font-medium">
          {formatQuantity(row.original.balanceAfter, unit)}
        </span>
      ),
      meta: { align: 'right' },
    }),
  ]);
}

/** One item: totals and its stock ledger (every movement, newest first). */
export function ItemLedger({ itemId }: { itemId: string }) {
  const { context } = useWorkspace();
  const slug = context.organization.slug;
  const orgId = context.organization.id;
  const canView = useCan('inventory.view');
  const item = useItem(orgId, itemId);
  const warehouses = useWarehouses(orgId, true, canView);
  const [warehouseId, setWarehouseId] = useState<string | undefined>();
  const ledger = useLedger(orgId, itemId, warehouseId);
  const rows = useMemo(() => ledger.data?.pages.flatMap((p) => p.data) ?? [], [ledger.data]);
  const unit = item.data?.unit ?? 'NOS';
  const columns = useMemo(() => ledgerColumns(unit, slug), [unit, slug]);

  const back = (
    <Link
      href={workspaceHref(slug, '/inventory')}
      className="inline-flex items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft aria-hidden className="size-4" /> Inventory
    </Link>
  );

  if (!canView || (item.isError && errorCode(item.error) === 'NOT_FOUND')) {
    return (
      <div className="space-y-4">
        {back}
        <EmptyState
          icon={SearchX}
          title="Item not found"
          description="It does not exist, or you do not have access to inventory."
        />
      </div>
    );
  }
  if (item.isError) {
    return (
      <div className="space-y-4">
        {back}
        <ErrorState
          message={errorText(item.error, 'Could not load the item.')}
          onRetry={() => void item.refetch()}
        />
      </div>
    );
  }
  if (item.isPending) {
    return (
      <div className="space-y-4">
        {back}
        <Skeleton className="h-10 w-72" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  const i = item.data;
  return (
    <div className="space-y-6">
      {back}
      <PageHeader
        title={i.name}
        description={[i.itemCode, i.category].filter(Boolean).join(' · ')}
        actions={i.archivedAt ? <ArchivedBadge /> : null}
      />
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="Total in stock" value={formatQuantity(i.totalQuantity, i.unit)} />
        <StatCard label="Stock value" value={formatMoney(i.totalValue)} />
        <StatCard
          label="Reorder level"
          value={i.reorderLevel ? formatQuantity(i.reorderLevel, i.unit) : '—'}
          {...(i.lowStock ? { hint: 'At or below the reorder level' } : {})}
        />
      </div>
      <DataTable
        caption={`Stock ledger of ${i.name}, newest first`}
        columns={columns}
        data={rows}
        getRowId={(e) => e.id}
        enableSorting={false}
        pagination={false}
        isLoading={ledger.isPending}
        error={
          ledger.isError
            ? {
                message: errorText(ledger.error, 'Could not load the ledger.'),
                onRetry: () => void ledger.refetch(),
              }
            : null
        }
        toolbar={
          <DataTableToolbar>
            <Select
              value={warehouseId ?? ALL}
              onValueChange={(v) => {
                setWarehouseId(v === ALL ? undefined : v);
              }}
            >
              <SelectTrigger size="sm" aria-label="Warehouse" className="w-full sm:w-56">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All warehouses</SelectItem>
                {(warehouses.data ?? []).map((w) => (
                  <SelectItem key={w.id} value={w.id}>
                    {w.code} · {w.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </DataTableToolbar>
        }
        emptyState={
          <EmptyState
            icon={History}
            title="No movements yet"
            description="Every receipt, issue, return, transfer and adjustment of this item appears here."
          />
        }
        footer={
          rows.length > 0 ? (
            <DataTableLoadMore
              hasMore={Boolean(ledger.hasNextPage)}
              onLoadMore={() => void ledger.fetchNextPage()}
              isLoading={ledger.isFetchingNextPage}
              summary={`Showing ${countOf(rows.length, 'entry', 'entries')}`}
            />
          ) : undefined
        }
      />
    </div>
  );
}
