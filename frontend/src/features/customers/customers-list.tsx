'use client';

import { Contact, Plus, SearchX } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useRef, useState } from 'react';
import { CUSTOMER_LABELS, KYC_STATUSES, type CustomerDto, type KycStatus } from '@buildora/shared';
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
import { useCan, useWorkspace } from '@/features/workspace/workspace-context';
import { formatDate } from '@/lib/format';
import { useCustomers, type CustomerFilters } from './api';
import { ArchivedBadge, KycStatusBadge } from './customer-badges';
import { CustomerFormDialog } from './customer-form-dialog';
import { errorText } from './errors';
import { useFocusReturn } from './use-focus-return';

/** Name as a real link (open in a new tab works); the row itself is clickable too. */
function CustomerNameCell({ customer }: { customer: CustomerDto }) {
  const { context } = useWorkspace();
  return (
    <span className="flex min-w-40 flex-wrap items-center gap-x-2 gap-y-1">
      <Link
        href={workspaceHref(context.organization.slug, `/customers/${customer.id}`)}
        // The row's own click handler would navigate a second time.
        onClick={(e) => {
          e.stopPropagation();
        }}
        className="font-medium hover:text-primary hover:underline focus-visible:underline focus-visible:outline-none"
      >
        {customer.fullName}
      </Link>
      {customer.archivedAt ? <ArchivedBadge /> : null}
    </span>
  );
}

/** Dates in the organization's time zone. */
function OrgDate({ iso }: { iso: string }) {
  const { context } = useWorkspace();
  return (
    <span className="whitespace-nowrap">
      {formatDate(iso, { timeZone: context.settings.timeZone })}
    </span>
  );
}

const muted = <span className="text-muted-foreground">—</span>;

const helper = dataTableColumns<CustomerDto>();
const columns = helper.columns([
  helper.accessor('customerCode', {
    header: 'Code',
    cell: (info) => <span className="font-mono text-xs whitespace-nowrap">{info.getValue()}</span>,
  }),
  helper.accessor('fullName', {
    header: 'Name',
    cell: (info) => <CustomerNameCell customer={info.row.original} />,
  }),
  helper.accessor('phone', {
    header: 'Phone',
    cell: (info) => <span className="whitespace-nowrap tabular">{info.getValue()}</span>,
  }),
  helper.accessor('email', {
    header: 'Email',
    cell: (info) => info.getValue() ?? muted,
    meta: { headerClassName: 'hidden md:table-cell', cellClassName: 'hidden md:table-cell' },
  }),
  helper.accessor('city', {
    header: 'City',
    cell: (info) => info.getValue() ?? muted,
    meta: { headerClassName: 'hidden lg:table-cell', cellClassName: 'hidden lg:table-cell' },
  }),
  helper.accessor('kycStatus', {
    header: 'KYC',
    cell: (info) => <KycStatusBadge status={info.getValue()} />,
  }),
  helper.accessor('createdAt', {
    header: 'Created',
    cell: (info) => <OrgDate iso={info.getValue()} />,
    meta: { headerClassName: 'hidden lg:table-cell', cellClassName: 'hidden lg:table-cell' },
  }),
]);

const kycOptions = KYC_STATUSES.map((s) => ({ value: s, label: CUSTOMER_LABELS.kycStatus[s] }));
const EMPTY_ROWS: CustomerDto[] = [];
const DEFAULT_PAGE_SIZE = 25;
/** Shorter searches match almost everything; wait for a second character. */
const MIN_QUERY = 2;

/**
 * Customers: searchable, filterable list (newest first, server cursor pagination).
 * `startCreating` opens the create dialog on arrival (the /customers/new shortcut);
 * cancelling it returns to /customers.
 */
export function CustomersList({ startCreating = false }: { startCreating?: boolean }) {
  const { context } = useWorkspace();
  const router = useRouter();
  const slug = context.organization.slug;
  const canView = useCan('customer.view');
  const canCreate = useCan('customer.create');

  const [q, setQ] = useState('');
  const [kycStatus, setKycStatus] = useState<KycStatus[]>([]);
  const [includeArchived, setIncludeArchived] = useState(false);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [pageIndex, setPageIndex] = useState(0);
  const appliedQ = q.length >= MIN_QUERY ? q : undefined;
  const filters = useMemo<CustomerFilters>(
    () => ({ q: appliedQ, kycStatus, includeArchived }),
    [appliedQ, kycStatus, includeArchived],
  );
  const customers = useCustomers(context.organization.id, filters, pageSize, canView);

  const [creating, setCreating] = useState(startCreating && canCreate);
  const createdRef = useRef(false);
  const newButtonRef = useRef<HTMLButtonElement>(null);
  useFocusReturn(creating, newButtonRef);

  // Server cursor pagination shown one page at a time (like the audit log): loaded
  // pages stay cached, so "Previous" is instant and "Next" fetches only new pages.
  const pages = customers.data?.pages;
  const loadedPages = pages?.length ?? 0;
  const current = Math.min(pageIndex, Math.max(loadedPages - 1, 0));
  const rows = pages?.[current]?.data ?? EMPTY_ROWS;
  const firstRow = (pages?.slice(0, current) ?? []).reduce((n, p) => n + p.data.length, 0) + 1;
  const hasNext = current + 1 < loadedPages || Boolean(customers.hasNextPage);

  const goNext = async () => {
    if (current + 1 < loadedPages) {
      setPageIndex(current + 1);
      return;
    }
    const result = await customers.fetchNextPage();
    if (!result.isError && (result.data?.pages.length ?? 0) > current + 1) {
      setPageIndex(current + 1);
    }
  };

  const filtered = Boolean(appliedQ) || kycStatus.length > 0 || includeArchived;
  const resetFilters = () => {
    setQ('');
    setKycStatus([]);
    setIncludeArchived(false);
    setPageIndex(0);
  };

  if (!canView) {
    return (
      <div className="space-y-6">
        <PageHeader title="Customers" />
        <EmptyState
          icon={Contact}
          title="No access to customers"
          description="Ask an administrator for the “View customers” permission."
        />
      </div>
    );
  }

  const newCustomerButton = (
    <Button
      onClick={() => {
        setCreating(true);
      }}
    >
      <Plus aria-hidden /> New customer
    </Button>
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Customers"
        description="People who buy from you: contact details, KYC and their enquiries."
        actions={
          canCreate ? (
            <Button
              ref={newButtonRef}
              onClick={() => {
                setCreating(true);
              }}
            >
              <Plus aria-hidden /> New customer
            </Button>
          ) : null
        }
      />

      <DataTable
        caption="Customers, newest first"
        columns={columns}
        data={rows}
        getRowId={(c) => c.id}
        // The server returns newest first and pages by cursor; sorting one page in the
        // browser would be misleading.
        enableSorting={false}
        pagination={false}
        isLoading={customers.isPending || customers.isPlaceholderData}
        onRowClick={(c) => {
          router.push(workspaceHref(slug, `/customers/${c.id}`));
        }}
        error={
          customers.isError
            ? {
                message: errorText(customers.error, 'Could not load customers.'),
                onRetry: () => void customers.refetch(),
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
              placeholder="Name, code, phone or email"
              aria-label="Search customers"
              className="sm:w-72"
            />
            <FilterDropdown
              label="KYC status"
              options={kycOptions}
              selected={kycStatus}
              onChange={(next) => {
                setKycStatus(next as KycStatus[]);
                setPageIndex(0);
              }}
            />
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
              title="No customers match"
              description="Try a different search or filter."
              action={
                <Button variant="outline" onClick={resetFilters}>
                  Clear filters
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={Contact}
              title="No customers yet"
              description="Add a customer here, or convert a lead once they are ready to buy."
              action={canCreate ? newCustomerButton : undefined}
            />
          )
        }
        footer={
          rows.length > 0 && !customers.isError ? (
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
              // While a new search loads, the rows are the previous result: no paging.
              isLoading={customers.isFetchingNextPage || customers.isPlaceholderData}
              pageLabel={`Page ${String(current + 1)}`}
              summary={`Customers ${String(firstRow)}–${String(firstRow + rows.length - 1)}`}
            />
          ) : undefined
        }
      />

      <CustomerFormDialog
        open={creating}
        customer={null}
        onClose={() => {
          setCreating(false);
          // Cancelled on /customers/new: back to the plain list. (After a create, the
          // dialog navigates to the new customer first and calls onClose afterwards.)
          if (startCreating && !createdRef.current) {
            router.replace(workspaceHref(slug, '/customers'));
          }
        }}
        onCreated={(c) => {
          createdRef.current = true;
          router.push(workspaceHref(slug, `/customers/${c.id}`));
        }}
      />
    </div>
  );
}
