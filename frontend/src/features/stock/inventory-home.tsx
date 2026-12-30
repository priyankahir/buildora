'use client';

import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  Boxes,
  ChevronDown,
  ClipboardCheck,
  Pencil,
  Plus,
  SearchX,
  Warehouse as WarehouseIcon,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useRef, useState } from 'react';
import {
  STOCK_DOCUMENT_STATUSES,
  STOCK_DOCUMENT_TYPES,
  STOCK_LABELS,
  type InventoryItemDto,
  type StockBalanceDto,
  type StockDocumentDto,
  type StockDocumentStatus,
  type StockDocumentType,
  type WarehouseDto,
} from '@buildora/shared';
import { workspaceHref } from '@/components/layout/navigation';
import { DataTable, dataTableColumns } from '@/components/shared/data-table/data-table';
import { DataTableLoadMore } from '@/components/shared/data-table/data-table-pagination';
import { DataTableToolbar } from '@/components/shared/data-table/data-table-toolbar';
import { PageHeader } from '@/components/shared/page-header';
import { SearchInput } from '@/components/shared/search-input';
import { EmptyState } from '@/components/shared/states';
import { StatusBadge } from '@/components/shared/status-badge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ArchivedBadge } from '@/features/customers/customer-badges';
import { errorText } from '@/features/customers/errors';
import { useCan, useWorkspace } from '@/features/workspace/workspace-context';
import { formatDate, formatMoney } from '@/lib/format';
import { useBalances, useItems, useStockDocuments, useWarehouses, type MovementKind } from './api';
import { ItemFormDialog, WarehouseFormDialog } from './catalog-dialogs';
import { countOf, formatQuantity, sumMoney } from './format';
import { MovementDialog } from './movement-dialog';

const ALL = '__all__';
const MIN_QUERY = 2;
const muted = <span className="text-muted-foreground">—</span>;
const EMPTY_BALANCES: StockBalanceDto[] = [];
const EMPTY_WAREHOUSES: WarehouseDto[] = [];

/** A compact single-choice filter ("All …" or one value). */
export function FilterSelect({
  label,
  value,
  allLabel,
  options,
  onChange,
}: {
  label: string;
  value: string | undefined;
  allLabel: string;
  options: { value: string; label: string }[];
  onChange: (value: string | undefined) => void;
}) {
  return (
    <Select
      value={value ?? ALL}
      onValueChange={(next) => {
        onChange(next === ALL ? undefined : next);
      }}
    >
      <SelectTrigger size="sm" aria-label={label} className="w-full sm:w-52">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{allLabel}</SelectItem>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function ItemLink({ id, name }: { id: string; name: string }) {
  const { context } = useWorkspace();
  return (
    <Link
      href={workspaceHref(context.organization.slug, `/inventory/items/${id}`)}
      onClick={(e) => {
        e.stopPropagation();
      }}
      className="font-medium hover:text-primary hover:underline focus-visible:underline focus-visible:outline-none"
    >
      {name}
    </Link>
  );
}

// ─── Stock (balances) ───────────────────────────────────────────────────────────

const balanceHelper = dataTableColumns<StockBalanceDto>();
const balanceColumns = balanceHelper.columns([
  balanceHelper.display({
    id: 'item',
    header: 'Item',
    cell: ({ row }) => (
      <span className="flex flex-col">
        <ItemLink id={row.original.item.id} name={row.original.item.name} />
        <span className="font-mono text-xs text-muted-foreground">
          {row.original.item.itemCode}
        </span>
      </span>
    ),
  }),
  balanceHelper.display({
    id: 'warehouse',
    header: 'Warehouse',
    cell: ({ row }) => <span className="whitespace-nowrap">{row.original.warehouse.code}</span>,
  }),
  balanceHelper.display({
    id: 'quantity',
    header: 'In stock',
    cell: ({ row }) => (
      <span className="tabular whitespace-nowrap">
        {formatQuantity(row.original.quantity, row.original.item.unit)}
      </span>
    ),
    meta: { align: 'right' },
  }),
  balanceHelper.display({
    id: 'avg',
    header: 'Average cost',
    cell: ({ row }) =>
      row.original.averageCost ? (
        <span className="tabular">{formatMoney(row.original.averageCost)}</span>
      ) : (
        muted
      ),
    meta: {
      align: 'right',
      headerClassName: 'hidden md:table-cell',
      cellClassName: 'hidden md:table-cell',
    },
  }),
  balanceHelper.display({
    id: 'value',
    header: 'Value',
    cell: ({ row }) => <span className="tabular">{formatMoney(row.original.value)}</span>,
    meta: { align: 'right' },
  }),
]);

function StockTab({ warehouses }: { warehouses: WarehouseDto[] }) {
  const { context } = useWorkspace();
  const [warehouseId, setWarehouseId] = useState<string | undefined>();
  const [q, setQ] = useState('');
  const appliedQ = q.length >= MIN_QUERY ? q : undefined;
  const balances = useBalances(context.organization.id, { warehouseId, q: appliedQ });
  const rows = balances.data ?? EMPTY_BALANCES;
  const filtered = Boolean(warehouseId) || Boolean(appliedQ);
  const total = sumMoney(rows.map((r) => r.value));

  return (
    <DataTable
      caption="Stock in hand per warehouse and item"
      columns={balanceColumns}
      data={rows}
      getRowId={(b) => `${b.warehouse.id}:${b.item.id}`}
      enableSorting={false}
      itemLabel="stock rows"
      isLoading={balances.isPending}
      error={
        balances.isError
          ? {
              message: errorText(balances.error, 'Could not load stock.'),
              onRetry: () => void balances.refetch(),
            }
          : null
      }
      toolbar={
        <DataTableToolbar
          onReset={
            filtered
              ? () => {
                  setWarehouseId(undefined);
                  setQ('');
                }
              : undefined
          }
          actions={
            rows.length > 0 ? (
              <span className="text-[13px] text-muted-foreground">
                Value shown:{' '}
                <span className="tabular font-medium text-foreground">{formatMoney(total)}</span>
              </span>
            ) : null
          }
        >
          <SearchInput
            value={q}
            onChange={setQ}
            placeholder="Item name, code or category"
            aria-label="Search stock"
            className="sm:w-72"
          />
          <FilterSelect
            label="Warehouse"
            value={warehouseId}
            allLabel="All warehouses"
            options={warehouses.map((w) => ({ value: w.id, label: `${w.code} · ${w.name}` }))}
            onChange={setWarehouseId}
          />
        </DataTableToolbar>
      }
      emptyState={
        filtered ? (
          <EmptyState
            icon={SearchX}
            title="Nothing in stock matches"
            description="Try another search or warehouse."
          />
        ) : (
          <EmptyState
            icon={Boxes}
            title="No stock yet"
            description="Add items and warehouses, then record opening stock with an adjustment. Goods receipts from purchase orders will add stock later."
          />
        )
      }
    />
  );
}

// ─── Items ──────────────────────────────────────────────────────────────────────

function ItemsTab({ onEdit }: { onEdit: ((item: InventoryItemDto) => void) | null }) {
  const { context } = useWorkspace();
  const [q, setQ] = useState('');
  const [lowStock, setLowStock] = useState(false);
  const [includeArchived, setIncludeArchived] = useState(false);
  const appliedQ = q.length >= MIN_QUERY ? q : undefined;
  const items = useItems(context.organization.id, { q: appliedQ, lowStock, includeArchived }, 50);
  const rows = useMemo(() => items.data?.pages.flatMap((p) => p.data) ?? [], [items.data]);
  const filtered = Boolean(appliedQ) || lowStock || includeArchived;

  const columns = useMemo(() => {
    const h = dataTableColumns<InventoryItemDto>();
    return h.columns([
      h.accessor('itemCode', {
        header: 'Code',
        cell: (info) => (
          <span className="font-mono text-xs whitespace-nowrap">{info.getValue()}</span>
        ),
      }),
      h.display({
        id: 'name',
        header: 'Name',
        cell: ({ row }) => (
          <span className="flex flex-wrap items-center gap-2">
            <ItemLink id={row.original.id} name={row.original.name} />
            {row.original.archivedAt ? <ArchivedBadge /> : null}
            {row.original.lowStock ? (
              <Badge variant="secondary" className="gap-1 bg-warning-soft text-warning-text">
                <AlertTriangle aria-hidden className="size-3" /> Low stock
              </Badge>
            ) : null}
          </span>
        ),
      }),
      h.accessor('category', {
        header: 'Category',
        cell: (info) => info.getValue() ?? muted,
        meta: { headerClassName: 'hidden md:table-cell', cellClassName: 'hidden md:table-cell' },
      }),
      h.display({
        id: 'total',
        header: 'Total in stock',
        cell: ({ row }) => (
          <span className="tabular whitespace-nowrap">
            {formatQuantity(row.original.totalQuantity, row.original.unit)}
          </span>
        ),
        meta: { align: 'right' },
      }),
      h.display({
        id: 'reorder',
        header: 'Reorder at',
        cell: ({ row }) =>
          row.original.reorderLevel ? (
            <span className="tabular">
              {formatQuantity(row.original.reorderLevel, row.original.unit)}
            </span>
          ) : (
            muted
          ),
        meta: {
          align: 'right',
          headerClassName: 'hidden lg:table-cell',
          cellClassName: 'hidden lg:table-cell',
        },
      }),
      h.display({
        id: 'value',
        header: 'Value',
        cell: ({ row }) => <span className="tabular">{formatMoney(row.original.totalValue)}</span>,
        meta: { align: 'right' },
      }),
      h.display({
        id: 'actions',
        header: () => <span className="sr-only">Actions</span>,
        cell: ({ row }) =>
          onEdit && !row.original.archivedAt ? (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Edit ${row.original.name}`}
              onClick={(e) => {
                e.stopPropagation();
                onEdit(row.original);
              }}
            >
              <Pencil aria-hidden />
            </Button>
          ) : null,
        meta: { align: 'right' },
      }),
    ]);
  }, [onEdit]);

  const reset = () => {
    setQ('');
    setLowStock(false);
    setIncludeArchived(false);
  };

  return (
    <DataTable
      caption="Inventory items, newest first"
      columns={columns}
      data={rows}
      getRowId={(i) => i.id}
      enableSorting={false}
      pagination={false}
      isLoading={items.isPending || items.isPlaceholderData}
      error={
        items.isError
          ? {
              message: errorText(items.error, 'Could not load items.'),
              onRetry: () => void items.refetch(),
            }
          : null
      }
      toolbar={
        <DataTableToolbar onReset={filtered ? reset : undefined}>
          <SearchInput
            value={q}
            onChange={setQ}
            placeholder="Name, code or category"
            aria-label="Search items"
            className="sm:w-72"
          />
          <label className="inline-flex h-8 cursor-pointer items-center gap-2 rounded-lg border border-dashed px-2.5 text-sm font-medium whitespace-nowrap hover:bg-muted">
            <Checkbox
              checked={lowStock}
              onCheckedChange={(next) => {
                setLowStock(next === true);
              }}
            />
            Low stock only
          </label>
          <label className="inline-flex h-8 cursor-pointer items-center gap-2 rounded-lg border border-dashed px-2.5 text-sm font-medium whitespace-nowrap hover:bg-muted">
            <Checkbox
              checked={includeArchived}
              onCheckedChange={(next) => {
                setIncludeArchived(next === true);
              }}
            />
            Include archived
          </label>
        </DataTableToolbar>
      }
      emptyState={
        filtered ? (
          <EmptyState
            icon={SearchX}
            title="No items match"
            description="Try a different search or filter."
          />
        ) : (
          <EmptyState
            icon={Boxes}
            title="No items yet"
            description="Add the materials you keep in stock: cement, steel, sand, tiles…"
          />
        )
      }
      footer={
        rows.length > 0 ? (
          <DataTableLoadMore
            hasMore={Boolean(items.hasNextPage)}
            onLoadMore={() => void items.fetchNextPage()}
            isLoading={items.isFetchingNextPage}
            summary={`Showing ${countOf(rows.length, 'item')}`}
          />
        ) : undefined
      }
    />
  );
}

// ─── Warehouses ─────────────────────────────────────────────────────────────────

function WarehousesTab({
  warehouses,
  isPending,
  error,
  onRetry,
  onEdit,
}: {
  warehouses: WarehouseDto[];
  isPending: boolean;
  error: unknown;
  onRetry: () => void;
  onEdit: ((w: WarehouseDto) => void) | null;
}) {
  const columns = useMemo(() => {
    const h = dataTableColumns<WarehouseDto>();
    return h.columns([
      h.accessor('code', {
        header: 'Code',
        cell: (info) => <span className="font-mono text-xs">{info.getValue()}</span>,
      }),
      h.display({
        id: 'name',
        header: 'Name',
        cell: ({ row }) => (
          <span className="flex flex-wrap items-center gap-2 font-medium">
            {row.original.name}
            {row.original.archivedAt ? <ArchivedBadge /> : null}
          </span>
        ),
      }),
      h.display({
        id: 'kind',
        header: 'Serves',
        cell: ({ row }) =>
          row.original.project ? (
            <span>Site store · {row.original.project.name}</span>
          ) : (
            <span className="text-muted-foreground">Central store (any project)</span>
          ),
      }),
      h.display({
        id: 'value',
        header: 'Stock value',
        cell: ({ row }) => <span className="tabular">{formatMoney(row.original.stockValue)}</span>,
        meta: { align: 'right' },
      }),
      h.display({
        id: 'actions',
        header: () => <span className="sr-only">Actions</span>,
        cell: ({ row }) =>
          onEdit && !row.original.archivedAt ? (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Edit ${row.original.name}`}
              onClick={() => {
                onEdit(row.original);
              }}
            >
              <Pencil aria-hidden />
            </Button>
          ) : null,
        meta: { align: 'right' },
      }),
    ]);
  }, [onEdit]);

  return (
    <DataTable
      caption="Warehouses"
      columns={columns}
      data={warehouses}
      getRowId={(w) => w.id}
      enableSorting={false}
      itemLabel="warehouses"
      isLoading={isPending}
      error={error ? { message: errorText(error, 'Could not load warehouses.'), onRetry } : null}
      emptyState={
        <EmptyState
          icon={WarehouseIcon}
          title="No warehouses yet"
          description="Add a central store, and a site store for each project that keeps its own stock."
        />
      }
    />
  );
}

// ─── Movements ──────────────────────────────────────────────────────────────────

const documentHelper = dataTableColumns<StockDocumentDto>();
const documentColumns = documentHelper.columns([
  documentHelper.accessor('documentNumber', {
    header: 'Number',
    cell: (info) => <span className="font-mono text-xs whitespace-nowrap">{info.getValue()}</span>,
  }),
  documentHelper.display({
    id: 'type',
    header: 'Movement',
    cell: ({ row }) => STOCK_LABELS.documentType[row.original.type],
  }),
  documentHelper.display({
    id: 'where',
    header: 'Where',
    cell: ({ row }) => {
      const d = row.original;
      const to = d.toWarehouse?.code ?? d.project?.name;
      return (
        <span className="whitespace-nowrap">
          {d.type === 'RETURN'
            ? `${d.project?.name ?? ''} → ${d.warehouse.code}`
            : to
              ? `${d.warehouse.code} → ${to}`
              : d.warehouse.code}
        </span>
      );
    },
  }),
  documentHelper.display({
    id: 'date',
    header: 'Date',
    cell: ({ row }) => (
      <span className="whitespace-nowrap">{formatDate(row.original.documentDate)}</span>
    ),
    meta: { headerClassName: 'hidden md:table-cell', cellClassName: 'hidden md:table-cell' },
  }),
  documentHelper.display({
    id: 'status',
    header: 'Status',
    cell: ({ row }) => (
      <StatusBadge
        status={row.original.status}
        label={STOCK_LABELS.documentStatus[row.original.status]}
      />
    ),
  }),
  documentHelper.display({
    id: 'value',
    header: 'Value',
    cell: ({ row }) =>
      row.original.totalValue ? (
        <span className="tabular">{formatMoney(row.original.totalValue)}</span>
      ) : (
        muted
      ),
    meta: { align: 'right' },
  }),
]);

function MovementsTab({ warehouses }: { warehouses: WarehouseDto[] }) {
  const { context } = useWorkspace();
  const router = useRouter();
  const [type, setType] = useState<StockDocumentType | undefined>();
  const [status, setStatus] = useState<StockDocumentStatus | undefined>();
  const [warehouseId, setWarehouseId] = useState<string | undefined>();
  const docs = useStockDocuments(context.organization.id, { type, status, warehouseId }, 50);
  const rows = useMemo(() => docs.data?.pages.flatMap((p) => p.data) ?? [], [docs.data]);
  const filtered = Boolean(type) || Boolean(status) || Boolean(warehouseId);

  return (
    <DataTable
      caption="Stock movements, newest first"
      columns={documentColumns}
      data={rows}
      getRowId={(d) => d.id}
      enableSorting={false}
      pagination={false}
      isLoading={docs.isPending || docs.isPlaceholderData}
      onRowClick={(d) => {
        router.push(workspaceHref(context.organization.slug, `/inventory/movements/${d.id}`));
      }}
      error={
        docs.isError
          ? {
              message: errorText(docs.error, 'Could not load movements.'),
              onRetry: () => void docs.refetch(),
            }
          : null
      }
      toolbar={
        <DataTableToolbar
          onReset={
            filtered
              ? () => {
                  setType(undefined);
                  setStatus(undefined);
                  setWarehouseId(undefined);
                }
              : undefined
          }
        >
          <FilterSelect
            label="Movement type"
            value={type}
            allLabel="All movements"
            options={STOCK_DOCUMENT_TYPES.map((t) => ({
              value: t,
              label: STOCK_LABELS.documentType[t],
            }))}
            onChange={(v) => {
              setType(v as StockDocumentType | undefined);
            }}
          />
          <FilterSelect
            label="Status"
            value={status}
            allLabel="Any status"
            options={STOCK_DOCUMENT_STATUSES.map((s) => ({
              value: s,
              label: STOCK_LABELS.documentStatus[s],
            }))}
            onChange={(v) => {
              setStatus(v as StockDocumentStatus | undefined);
            }}
          />
          <FilterSelect
            label="Warehouse"
            value={warehouseId}
            allLabel="All warehouses"
            options={warehouses.map((w) => ({ value: w.id, label: `${w.code} · ${w.name}` }))}
            onChange={setWarehouseId}
          />
        </DataTableToolbar>
      }
      emptyState={
        filtered ? (
          <EmptyState
            icon={SearchX}
            title="No movements match"
            description="Try a different filter."
          />
        ) : (
          <EmptyState
            icon={ArrowLeftRight}
            title="No movements yet"
            description="Issues, returns, transfers and adjustments appear here."
          />
        )
      }
      footer={
        rows.length > 0 ? (
          <DataTableLoadMore
            hasMore={Boolean(docs.hasNextPage)}
            onLoadMore={() => void docs.fetchNextPage()}
            isLoading={docs.isFetchingNextPage}
            summary={`Showing ${countOf(rows.length, 'movement')}`}
          />
        ) : undefined
      }
    />
  );
}

// ─── Page ───────────────────────────────────────────────────────────────────────

type InventoryTab = 'stock' | 'items' | 'warehouses' | 'movements';

const MOVEMENT_MENU: { kind: MovementKind; label: string; icon: typeof Boxes }[] = [
  { kind: 'ISSUE', label: 'Issue to site', icon: ArrowUpFromLine },
  { kind: 'RETURN', label: 'Return from site', icon: ArrowDownToLine },
  { kind: 'TRANSFER', label: 'Transfer between stores', icon: ArrowLeftRight },
  { kind: 'ADJUSTMENT', label: 'Request adjustment', icon: ClipboardCheck },
];

/** Inventory & materials: stock in hand, items, warehouses and the movement history. */
export function InventoryHome() {
  const { context } = useWorkspace();
  const router = useRouter();
  const orgId = context.organization.id;
  const canView = useCan('inventory.view');
  const canItems = useCan('inventory.item.manage');
  const canWarehouses = useCan('inventory.warehouse.manage');
  const canIssue = useCan('inventory.stock.issue');
  const canTransfer = useCan('inventory.stock.transfer');
  const canAdjust = useCan('inventory.stock.adjust');
  const allowed: Record<MovementKind, boolean> = {
    ISSUE: canIssue,
    RETURN: canIssue,
    TRANSFER: canTransfer,
    ADJUSTMENT: canAdjust,
  };
  const movements = MOVEMENT_MENU.filter((m) => allowed[m.kind]);

  const [tab, setTab] = useState<InventoryTab>('stock');
  const [movement, setMovement] = useState<MovementKind | null>(null);
  /** Set when a menu choice opens a dialog, so the menu does not pull focus back. */
  const openingDialog = useRef(false);
  const [editingItem, setEditingItem] = useState<InventoryItemDto | null | undefined>(undefined);
  const [editingWarehouse, setEditingWarehouse] = useState<WarehouseDto | null | undefined>(
    undefined,
  );
  const warehouses = useWarehouses(orgId, false, canView);
  const warehouseRows = warehouses.data ?? EMPTY_WAREHOUSES;

  if (!canView) {
    return (
      <div className="space-y-6">
        <PageHeader title="Inventory & materials" />
        <EmptyState
          icon={Boxes}
          title="No access to inventory"
          description="Ask an administrator for the “View stock and materials” permission."
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Inventory & materials"
        description="What is in each store, what went to which site, and every movement in between."
        actions={
          <>
            {tab === 'items' && canItems ? (
              <Button
                variant="outline"
                onClick={() => {
                  setEditingItem(null);
                }}
              >
                <Plus aria-hidden /> New item
              </Button>
            ) : null}
            {tab === 'warehouses' && canWarehouses ? (
              <Button
                variant="outline"
                onClick={() => {
                  setEditingWarehouse(null);
                }}
              >
                <Plus aria-hidden /> New warehouse
              </Button>
            ) : null}
            {movements.length > 0 ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button>
                    Record movement <ChevronDown aria-hidden />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="end"
                  onCloseAutoFocus={(e) => {
                    // A dialog opens from this menu: leave focus in the dialog.
                    if (openingDialog.current) {
                      e.preventDefault();
                      openingDialog.current = false;
                    }
                  }}
                >
                  {movements.map((m) => (
                    <DropdownMenuItem
                      key={m.kind}
                      onSelect={() => {
                        openingDialog.current = true;
                        setMovement(m.kind);
                      }}
                    >
                      <m.icon aria-hidden /> {m.label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </>
        }
      />

      <Tabs
        value={tab}
        onValueChange={(value) => {
          setTab(value as InventoryTab);
        }}
      >
        <TabsList aria-label="Inventory sections">
          <TabsTrigger value="stock">Stock</TabsTrigger>
          <TabsTrigger value="items">Items</TabsTrigger>
          <TabsTrigger value="warehouses">Warehouses</TabsTrigger>
          <TabsTrigger value="movements">Movements</TabsTrigger>
        </TabsList>
        <TabsContent value="stock" className="min-h-96">
          <StockTab warehouses={warehouseRows} />
        </TabsContent>
        <TabsContent value="items" className="min-h-96">
          <ItemsTab onEdit={canItems ? setEditingItem : null} />
        </TabsContent>
        <TabsContent value="warehouses" className="min-h-96">
          <WarehousesTab
            warehouses={warehouseRows}
            isPending={warehouses.isPending}
            error={warehouses.isError ? warehouses.error : null}
            onRetry={() => void warehouses.refetch()}
            onEdit={canWarehouses ? setEditingWarehouse : null}
          />
        </TabsContent>
        <TabsContent value="movements" className="min-h-96">
          <MovementsTab warehouses={warehouseRows} />
        </TabsContent>
      </Tabs>

      {movement ? (
        <MovementDialog
          key={movement}
          kind={movement}
          open
          onClose={() => {
            setMovement(null);
          }}
          onRecorded={(doc) => {
            router.push(workspaceHref(context.organization.slug, `/inventory/movements/${doc.id}`));
          }}
        />
      ) : null}
      <ItemFormDialog
        open={editingItem !== undefined}
        item={editingItem ?? null}
        onClose={() => {
          setEditingItem(undefined);
        }}
      />
      <WarehouseFormDialog
        open={editingWarehouse !== undefined}
        warehouse={editingWarehouse ?? null}
        onClose={() => {
          setEditingWarehouse(undefined);
        }}
      />
    </div>
  );
}
