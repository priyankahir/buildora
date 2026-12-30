'use client';

import { ClipboardList, Plus, SearchX, ShoppingCart } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import {
  PROCUREMENT_LABELS,
  PURCHASE_ORDER_STATUSES,
  PURCHASE_REQUEST_STATUSES,
  type PermissionKey,
  type PurchaseOrderDto,
  type PurchaseOrderStatus,
  type PurchaseRequestDto,
  type PurchaseRequestStatus,
} from '@buildora/shared';
import { workspaceHref } from '@/components/layout/navigation';
import { DataTable, dataTableColumns } from '@/components/shared/data-table/data-table';
import { DataTableLoadMore } from '@/components/shared/data-table/data-table-pagination';
import { DataTableToolbar } from '@/components/shared/data-table/data-table-toolbar';
import { PageHeader } from '@/components/shared/page-header';
import { SearchInput } from '@/components/shared/search-input';
import { EmptyState } from '@/components/shared/states';
import { StatusBadge } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { errorText } from '@/features/customers/errors';
import { countOf } from '@/features/stock/format';
import { FilterSelect } from '@/features/stock/inventory-home';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { formatDate, formatMoney } from '@/lib/format';
import { usePurchaseOrders, usePurchaseRequests } from './api';
import { PurchaseRequestDialog } from './procurement-dialogs';

const MIN_QUERY = 2;
const muted = <span className="text-muted-foreground">—</span>;

const SEE_REQUESTS: PermissionKey[] = [
  'procurement.request.view',
  'procurement.request.create',
  'procurement.quotation.manage',
  'procurement.po.view',
  'procurement.po.create',
];

const rq = dataTableColumns<PurchaseRequestDto>();
const requestColumns = rq.columns([
  rq.accessor('requestNumber', {
    header: 'Request',
    cell: (info) => (
      <span className="font-mono text-[13px] whitespace-nowrap">{info.getValue()}</span>
    ),
  }),
  rq.accessor('createdAt', { header: 'Raised', cell: (info) => formatDate(info.getValue()) }),
  rq.display({
    id: 'where',
    header: 'For',
    cell: ({ row }) => (
      <span className="flex flex-col">
        <span>{row.original.project?.name ?? 'General stock'}</span>
        <span className="text-xs text-muted-foreground">{row.original.warehouse.code}</span>
      </span>
    ),
  }),
  rq.display({
    id: 'items',
    header: 'Items',
    cell: ({ row }) => <span className="tabular">{row.original.lineCount}</span>,
    meta: { align: 'right' },
  }),
  rq.display({
    id: 'value',
    header: 'Expected value',
    cell: ({ row }) => <span className="tabular">{formatMoney(row.original.estimatedAmount)}</span>,
    meta: { align: 'right' },
  }),
  rq.display({
    id: 'neededBy',
    header: 'Needed by',
    cell: ({ row }) => (row.original.neededBy ? formatDate(row.original.neededBy) : muted),
  }),
  rq.display({
    id: 'by',
    header: 'Requested by',
    cell: ({ row }) => row.original.requestedBy.name,
  }),
  rq.display({
    id: 'status',
    header: 'Status',
    cell: ({ row }) => (
      <StatusBadge
        status={row.original.status}
        label={PROCUREMENT_LABELS.requestStatus[row.original.status]}
      />
    ),
  }),
]);

const po = dataTableColumns<PurchaseOrderDto>();
const orderColumns = po.columns([
  po.accessor('poNumber', {
    header: 'Order',
    cell: (info) => (
      <span className="font-mono text-[13px] whitespace-nowrap">{info.getValue()}</span>
    ),
  }),
  po.accessor('orderDate', { header: 'Date', cell: (info) => formatDate(info.getValue()) }),
  po.display({ id: 'vendor', header: 'Supplier', cell: ({ row }) => row.original.vendor.name }),
  po.display({
    id: 'where',
    header: 'Deliver to',
    cell: ({ row }) => (
      <span className="flex flex-col">
        <span>{row.original.warehouse.code}</span>
        <span className="text-xs text-muted-foreground">
          {row.original.project?.name ?? 'General stock'}
        </span>
      </span>
    ),
  }),
  po.display({
    id: 'total',
    header: 'Total',
    cell: ({ row }) => <span className="tabular">{formatMoney(row.original.total)}</span>,
    meta: { align: 'right' },
  }),
  po.display({
    id: 'expected',
    header: 'Expected',
    cell: ({ row }) => (row.original.expectedDate ? formatDate(row.original.expectedDate) : muted),
  }),
  po.display({
    id: 'status',
    header: 'Status',
    cell: ({ row }) => (
      <StatusBadge
        status={row.original.status}
        label={PROCUREMENT_LABELS.orderStatus[row.original.status]}
      />
    ),
  }),
]);

function RequestsTab() {
  const { context } = useWorkspace();
  const router = useRouter();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<PurchaseRequestStatus | undefined>();
  const appliedQ = q.length >= MIN_QUERY ? q : undefined;
  const list = usePurchaseRequests(context.organization.id, { q: appliedQ, status }, 50);
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.data) ?? [], [list.data]);
  const filtered = Boolean(appliedQ) || Boolean(status);

  return (
    <DataTable
      caption="Purchase requests, newest first"
      columns={requestColumns}
      data={rows}
      getRowId={(r) => r.id}
      enableSorting={false}
      pagination={false}
      isLoading={list.isPending || list.isPlaceholderData}
      onRowClick={(r) => {
        router.push(workspaceHref(context.organization.slug, `/procurement/requests/${r.id}`));
      }}
      error={
        list.isError
          ? {
              message: errorText(list.error, 'Could not load purchase requests.'),
              onRetry: () => void list.refetch(),
            }
          : null
      }
      toolbar={
        <DataTableToolbar
          onReset={
            filtered
              ? () => {
                  setQ('');
                  setStatus(undefined);
                }
              : undefined
          }
        >
          <SearchInput
            value={q}
            onChange={setQ}
            placeholder="Request number"
            aria-label="Search purchase requests"
            className="sm:w-60"
          />
          <FilterSelect
            label="Status"
            value={status}
            allLabel="Any status"
            options={PURCHASE_REQUEST_STATUSES.map((s) => ({
              value: s,
              label: PROCUREMENT_LABELS.requestStatus[s],
            }))}
            onChange={(v) => {
              setStatus(v as PurchaseRequestStatus | undefined);
            }}
          />
        </DataTableToolbar>
      }
      emptyState={
        filtered ? (
          <EmptyState
            icon={SearchX}
            title="No requests match"
            description="Try a different filter."
          />
        ) : (
          <EmptyState
            icon={ClipboardList}
            title="No purchase requests yet"
            description="Sites and stores ask for materials here; purchasing orders them once approved."
          />
        )
      }
      footer={
        rows.length > 0 ? (
          <DataTableLoadMore
            hasMore={Boolean(list.hasNextPage)}
            onLoadMore={() => void list.fetchNextPage()}
            isLoading={list.isFetchingNextPage}
            summary={`Showing ${countOf(rows.length, 'request')}`}
          />
        ) : undefined
      }
    />
  );
}

function OrdersTab() {
  const { context } = useWorkspace();
  const router = useRouter();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<PurchaseOrderStatus | undefined>();
  const appliedQ = q.length >= MIN_QUERY ? q : undefined;
  const list = usePurchaseOrders(context.organization.id, { q: appliedQ, status }, 50);
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.data) ?? [], [list.data]);
  const filtered = Boolean(appliedQ) || Boolean(status);

  return (
    <DataTable
      caption="Purchase orders, newest first"
      columns={orderColumns}
      data={rows}
      getRowId={(r) => r.id}
      enableSorting={false}
      pagination={false}
      isLoading={list.isPending || list.isPlaceholderData}
      onRowClick={(r) => {
        router.push(workspaceHref(context.organization.slug, `/procurement/orders/${r.id}`));
      }}
      error={
        list.isError
          ? {
              message: errorText(list.error, 'Could not load purchase orders.'),
              onRetry: () => void list.refetch(),
            }
          : null
      }
      toolbar={
        <DataTableToolbar
          onReset={
            filtered
              ? () => {
                  setQ('');
                  setStatus(undefined);
                }
              : undefined
          }
        >
          <SearchInput
            value={q}
            onChange={setQ}
            placeholder="Order number"
            aria-label="Search purchase orders"
            className="sm:w-60"
          />
          <FilterSelect
            label="Status"
            value={status}
            allLabel="Any status"
            options={PURCHASE_ORDER_STATUSES.map((s) => ({
              value: s,
              label: PROCUREMENT_LABELS.orderStatus[s],
            }))}
            onChange={(v) => {
              setStatus(v as PurchaseOrderStatus | undefined);
            }}
          />
        </DataTableToolbar>
      }
      emptyState={
        filtered ? (
          <EmptyState
            icon={SearchX}
            title="No orders match"
            description="Try a different filter."
          />
        ) : (
          <EmptyState
            icon={ShoppingCart}
            title="No purchase orders yet"
            description="Orders are raised from approved purchase requests."
          />
        )
      }
      footer={
        rows.length > 0 ? (
          <DataTableLoadMore
            hasMore={Boolean(list.hasNextPage)}
            onLoadMore={() => void list.fetchNextPage()}
            isLoading={list.isFetchingNextPage}
            summary={`Showing ${countOf(rows.length, 'order')}`}
          />
        ) : undefined
      }
    />
  );
}

type ProcurementTab = 'requests' | 'orders';

/** Procurement: purchase requests (with quotations) and purchase orders. */
export function ProcurementHome({ startCreating = false }: { startCreating?: boolean }) {
  const { context, permissions, permissionsAnywhere } = useWorkspace();
  const router = useRouter();
  const params = useSearchParams();
  const canRequests = SEE_REQUESTS.some((k) => permissionsAnywhere.has(k));
  const canOrders = permissions.has('procurement.po.view');
  const canCreate = permissionsAnywhere.has('procurement.request.create');
  const [tab, setTab] = useState<ProcurementTab>(
    params.get('tab') === 'orders' && canOrders ? 'orders' : canRequests ? 'requests' : 'orders',
  );
  const [creating, setCreating] = useState(startCreating && canCreate);

  if (!canRequests && !canOrders) {
    return (
      <div className="space-y-6">
        <PageHeader title="Procurement" />
        <EmptyState
          icon={ShoppingCart}
          title="No access to purchasing"
          description="Ask an administrator for a purchasing permission, such as “View purchase requests”."
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Procurement"
        description="Material requests, suppliers’ quotations side by side, purchase orders and deliveries."
        actions={
          canCreate ? (
            <Button
              onClick={() => {
                setCreating(true);
              }}
            >
              <Plus aria-hidden /> New purchase request
            </Button>
          ) : null
        }
      />
      <Tabs
        value={tab}
        onValueChange={(value) => {
          setTab(value as ProcurementTab);
        }}
      >
        <TabsList aria-label="Procurement sections">
          {canRequests ? <TabsTrigger value="requests">Purchase requests</TabsTrigger> : null}
          {canOrders ? <TabsTrigger value="orders">Purchase orders</TabsTrigger> : null}
        </TabsList>
        {canRequests ? (
          <TabsContent value="requests" className="min-h-96">
            <RequestsTab />
          </TabsContent>
        ) : null}
        {canOrders ? (
          <TabsContent value="orders" className="min-h-96">
            <OrdersTab />
          </TabsContent>
        ) : null}
      </Tabs>
      <PurchaseRequestDialog
        open={creating}
        onClose={() => {
          setCreating(false);
        }}
        onCreated={(request) => {
          router.push(
            workspaceHref(context.organization.slug, `/procurement/requests/${request.id}`),
          );
        }}
      />
    </div>
  );
}
