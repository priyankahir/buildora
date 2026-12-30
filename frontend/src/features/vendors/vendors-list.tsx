'use client';

import { Clock, Plus, SearchX, Truck } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useRef, useState } from 'react';
import { VENDOR_KINDS, VENDOR_LABELS, type VendorDto, type VendorKind } from '@buildora/shared';
import { workspaceHref } from '@/components/layout/navigation';
import { DataTable, dataTableColumns } from '@/components/shared/data-table/data-table';
import { DataTablePagination } from '@/components/shared/data-table/data-table-pagination';
import { DataTableToolbar } from '@/components/shared/data-table/data-table-toolbar';
import { FilterDropdown } from '@/components/shared/filter-dropdown';
import { PageHeader } from '@/components/shared/page-header';
import { SearchInput } from '@/components/shared/search-input';
import { EmptyState } from '@/components/shared/states';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { ArchivedBadge } from '@/features/customers/customer-badges';
import { errorText } from '@/features/customers/errors';
import { useFocusReturn } from '@/features/customers/use-focus-return';
import { useCan, useWorkspace } from '@/features/workspace/workspace-context';
import { useVendors, type VendorFilters } from './api';
import { VendorFormDialog } from './vendor-form-dialog';
import { VendorKindBadges } from './vendor-badges';

function VendorNameCell({ vendor }: { vendor: VendorDto }) {
  const { context } = useWorkspace();
  return (
    <span className="flex min-w-40 flex-wrap items-center gap-x-2 gap-y-1">
      <Link
        href={workspaceHref(context.organization.slug, `/vendors/${vendor.id}`)}
        onClick={(e) => {
          e.stopPropagation();
        }}
        className="font-medium hover:text-primary hover:underline focus-visible:underline focus-visible:outline-none"
      >
        {vendor.name}
      </Link>
      {vendor.archivedAt ? <ArchivedBadge /> : null}
    </span>
  );
}

function BankCell({ vendor }: { vendor: VendorDto }) {
  return (
    <span className="flex flex-col gap-0.5 whitespace-nowrap">
      {vendor.activeBankAccount ? (
        <span>
          {vendor.activeBankAccount.bankName}{' '}
          <span className="font-mono text-xs text-muted-foreground">
            {vendor.activeBankAccount.accountMasked}
          </span>
        </span>
      ) : (
        <span className="text-muted-foreground">None approved</span>
      )}
      {vendor.bankChangePending ? (
        <span className="inline-flex items-center gap-1 text-xs text-warning-text">
          <Clock aria-hidden className="size-3" /> Change waiting for approval
        </span>
      ) : null}
    </span>
  );
}

const muted = <span className="text-muted-foreground">—</span>;

const helper = dataTableColumns<VendorDto>();
const columns = helper.columns([
  helper.accessor('vendorCode', {
    header: 'Code',
    cell: (info) => <span className="font-mono text-xs whitespace-nowrap">{info.getValue()}</span>,
  }),
  helper.accessor('name', {
    header: 'Name',
    cell: (info) => <VendorNameCell vendor={info.row.original} />,
  }),
  helper.display({
    id: 'kind',
    header: 'Type',
    cell: (info) => <VendorKindBadges vendor={info.row.original} />,
  }),
  helper.accessor('category', {
    header: 'Supplies or trade',
    cell: (info) => info.getValue() ?? muted,
    meta: { headerClassName: 'hidden md:table-cell', cellClassName: 'hidden md:table-cell' },
  }),
  helper.accessor('gstin', {
    header: 'GSTIN',
    cell: (info) => {
      const v = info.getValue();
      return v ? <span className="font-mono text-xs">{v}</span> : muted;
    },
    meta: { headerClassName: 'hidden lg:table-cell', cellClassName: 'hidden lg:table-cell' },
  }),
  helper.accessor('city', {
    header: 'City',
    cell: (info) => info.getValue() ?? muted,
    meta: { headerClassName: 'hidden lg:table-cell', cellClassName: 'hidden lg:table-cell' },
  }),
  helper.display({
    id: 'bank',
    header: 'Bank account',
    cell: (info) => <BankCell vendor={info.row.original} />,
  }),
]);

const kindOptions = VENDOR_KINDS.map((k) => ({ value: k, label: VENDOR_LABELS.kind[k] }));
const EMPTY_ROWS: VendorDto[] = [];
const DEFAULT_PAGE_SIZE = 25;
const MIN_QUERY = 2;

/**
 * Vendors & contractors: searchable, filterable list (newest first, cursor pagination).
 * `startCreating` opens the create dialog on arrival (the /vendors/new shortcut).
 */
export function VendorsList({ startCreating = false }: { startCreating?: boolean }) {
  const { context } = useWorkspace();
  const router = useRouter();
  const slug = context.organization.slug;
  const canViewSuppliers = useCan('vendor.view');
  const canViewContractors = useCan('contractor.view');
  const canView = canViewSuppliers || canViewContractors;
  const canManageSuppliers = useCan('vendor.manage');
  const canManageContractors = useCan('contractor.manage');
  const canCreate = canManageSuppliers || canManageContractors;

  const [q, setQ] = useState('');
  const [kinds, setKinds] = useState<VendorKind[]>([]);
  const [bankPending, setBankPending] = useState(false);
  const [includeArchived, setIncludeArchived] = useState(false);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [pageIndex, setPageIndex] = useState(0);
  const appliedQ = q.length >= MIN_QUERY ? q : undefined;
  // One kind narrows the list; both (or none) means everything the member may see.
  const kind = kinds.length === 1 ? kinds[0] : undefined;
  const filters = useMemo<VendorFilters>(
    () => ({ q: appliedQ, kind, bankPending, includeArchived }),
    [appliedQ, kind, bankPending, includeArchived],
  );
  const vendors = useVendors(context.organization.id, filters, pageSize, canView);

  const [creating, setCreating] = useState(startCreating && canCreate);
  const createdRef = useRef(false);
  const newButtonRef = useRef<HTMLButtonElement>(null);
  useFocusReturn(creating, newButtonRef);

  const pages = vendors.data?.pages;
  const loadedPages = pages?.length ?? 0;
  const current = Math.min(pageIndex, Math.max(loadedPages - 1, 0));
  const rows = pages?.[current]?.data ?? EMPTY_ROWS;
  const firstRow = (pages?.slice(0, current) ?? []).reduce((n, p) => n + p.data.length, 0) + 1;
  const hasNext = current + 1 < loadedPages || Boolean(vendors.hasNextPage);

  const goNext = async () => {
    if (current + 1 < loadedPages) {
      setPageIndex(current + 1);
      return;
    }
    const result = await vendors.fetchNextPage();
    if (!result.isError && (result.data?.pages.length ?? 0) > current + 1) {
      setPageIndex(current + 1);
    }
  };

  const filtered = Boolean(appliedQ) || kinds.length > 0 || bankPending || includeArchived;
  const resetFilters = () => {
    setQ('');
    setKinds([]);
    setBankPending(false);
    setIncludeArchived(false);
    setPageIndex(0);
  };

  if (!canView) {
    return (
      <div className="space-y-6">
        <PageHeader title="Vendors & contractors" />
        <EmptyState
          icon={Truck}
          title="No access to vendors"
          description="Ask an administrator for the “View vendors” or “View contractors” permission."
        />
      </div>
    );
  }

  const openCreate = () => {
    setCreating(true);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Vendors & contractors"
        description="Suppliers you buy from and contractors who work on site, with their approved bank accounts."
        actions={
          canCreate ? (
            <Button ref={newButtonRef} onClick={openCreate}>
              <Plus aria-hidden /> New vendor
            </Button>
          ) : null
        }
      />

      <DataTable
        caption="Vendors and contractors, newest first"
        columns={columns}
        data={rows}
        getRowId={(v) => v.id}
        enableSorting={false}
        pagination={false}
        isLoading={vendors.isPending || vendors.isPlaceholderData}
        onRowClick={(v) => {
          router.push(workspaceHref(slug, `/vendors/${v.id}`));
        }}
        error={
          vendors.isError
            ? {
                message: errorText(vendors.error, 'Could not load vendors.'),
                onRetry: () => void vendors.refetch(),
              }
            : null
        }
        toolbar={
          <DataTableToolbar onReset={filtered ? resetFilters : undefined}>
            <SearchInput
              value={q}
              onChange={(value) => {
                setQ(value);
                setPageIndex(0);
              }}
              placeholder="Name, code, GSTIN or trade"
              aria-label="Search vendors"
              className="sm:w-72"
            />
            {canViewSuppliers && canViewContractors ? (
              <FilterDropdown
                label="Type"
                options={kindOptions}
                selected={kinds}
                onChange={(next) => {
                  setKinds(next as VendorKind[]);
                  setPageIndex(0);
                }}
              />
            ) : null}
            <label className="inline-flex h-8 cursor-pointer items-center gap-2 rounded-lg border border-dashed px-2.5 text-sm font-medium whitespace-nowrap hover:bg-muted">
              <Checkbox
                checked={bankPending}
                onCheckedChange={(next) => {
                  setBankPending(next === true);
                  setPageIndex(0);
                }}
              />
              Bank change waiting
            </label>
            <label className="inline-flex h-8 cursor-pointer items-center gap-2 rounded-lg border border-dashed px-2.5 text-sm font-medium whitespace-nowrap hover:bg-muted">
              <Checkbox
                checked={includeArchived}
                onCheckedChange={(next) => {
                  setIncludeArchived(next === true);
                  setPageIndex(0);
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
              title="No vendors match"
              description="Try a different search or filter."
              action={
                <Button variant="outline" onClick={resetFilters}>
                  Clear filters
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={Truck}
              title="No vendors yet"
              description="Add the suppliers and contractors you work with. Purchase orders and work orders will pick them from here."
              action={
                canCreate ? (
                  <Button onClick={openCreate}>
                    <Plus aria-hidden /> New vendor
                  </Button>
                ) : undefined
              }
            />
          )
        }
        footer={
          rows.length > 0 && !vendors.isError ? (
            <DataTablePagination
              pageSize={pageSize}
              onPageSizeChange={(size) => {
                setPageSize(size);
                setPageIndex(0);
              }}
              hasPrevious={current > 0}
              hasNext={hasNext}
              onPrevious={() => {
                setPageIndex(Math.max(current - 1, 0));
              }}
              onNext={() => {
                void goNext();
              }}
              isLoading={vendors.isFetchingNextPage || vendors.isPlaceholderData}
              pageLabel={`Page ${String(current + 1)}`}
              summary={`Vendors ${String(firstRow)}–${String(firstRow + rows.length - 1)}`}
            />
          ) : undefined
        }
      />

      <VendorFormDialog
        open={creating}
        vendor={null}
        onClose={() => {
          setCreating(false);
          if (startCreating && !createdRef.current) {
            router.replace(workspaceHref(slug, '/vendors'));
          }
        }}
        onCreated={(v) => {
          createdRef.current = true;
          router.push(workspaceHref(slug, `/vendors/${v.id}`));
        }}
      />
    </div>
  );
}
