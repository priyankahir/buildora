'use client';

import { FileText, SearchX } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useMemo, useState } from 'react';
import {
  FINANCE_LABELS,
  INVOICE_STATUSES,
  type InvoiceStatus,
  type InvoiceSummaryDto,
} from '@buildora/shared';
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
import { useCanSomewhere } from '@/features/projects/permissions';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { formatDate, formatMoney } from '@/lib/format';
import { useInvoices, type InvoiceFilters } from './api';
import { InvoiceStatusBadge } from './badges';
import { errorText } from './errors';
import { firstFinancePath } from './finance-nav';
import { useCursorPager } from './pager';
import { ProjectFilter, ALL_PROJECTS } from './project-filter';

const day = (d: string | null) => formatDate(d ? `${d}T00:00:00Z` : null, { timeZone: 'UTC' });

function NumberCell({ invoice }: { invoice: InvoiceSummaryDto }) {
  const { context } = useWorkspace();
  return (
    <Link
      href={workspaceHref(context.organization.slug, `/finance/invoices/${invoice.id}`)}
      onClick={(e) => {
        e.stopPropagation();
      }}
      className="font-mono text-xs font-medium whitespace-nowrap hover:text-primary hover:underline focus-visible:underline focus-visible:outline-none"
    >
      {invoice.invoiceNumber ?? 'Draft'}
    </Link>
  );
}

const helper = dataTableColumns<InvoiceSummaryDto>();
const columns = helper.columns([
  helper.accessor('invoiceNumber', {
    header: 'Demand',
    cell: (info) => <NumberCell invoice={info.row.original} />,
  }),
  helper.display({
    id: 'customer',
    header: 'Customer / booking',
    cell: (info) => {
      const i = info.row.original;
      return (
        <span className="min-w-36">
          <span className="block font-medium">{i.customer.fullName}</span>
          <span className="block font-mono text-xs text-muted-foreground">
            {i.booking.bookingNumber} · {i.project.code}
          </span>
        </span>
      );
    },
  }),
  helper.accessor('dueDate', {
    header: 'Due',
    cell: (info) => <span className="whitespace-nowrap">{day(info.getValue())}</span>,
  }),
  helper.accessor('total', {
    header: 'Amount',
    cell: (info) => (
      <span className="whitespace-nowrap tabular-nums">{formatMoney(info.getValue())}</span>
    ),
    meta: { headerClassName: 'text-right', cellClassName: 'text-right' },
  }),
  helper.accessor('outstanding', {
    header: 'Outstanding',
    cell: (info) => (
      <span className="whitespace-nowrap tabular-nums">{formatMoney(info.getValue())}</span>
    ),
    meta: {
      headerClassName: 'hidden text-right md:table-cell',
      cellClassName: 'hidden text-right md:table-cell',
    },
  }),
  helper.accessor('status', {
    header: 'Status',
    cell: (info) => (
      <InvoiceStatusBadge status={info.getValue()} overdue={info.row.original.overdue} />
    ),
  }),
]);

const statusOptions = INVOICE_STATUSES.map((s) => ({
  value: s,
  label: FINANCE_LABELS.invoiceStatus[s],
}));
const EMPTY: InvoiceSummaryDto[] = [];
const MIN_QUERY = 2;

/** Demands (invoices) across the projects the member may see, newest first. */
export function InvoicesList() {
  const canView = useCanSomewhere('finance.invoice.view');
  return canView ? <Demands /> : <NoDemandsAccess />;
}

/** Without demands access, /finance moves on to the first finance page the member may open. */
function NoDemandsAccess() {
  const { context, permissionsAnywhere } = useWorkspace();
  const router = useRouter();
  const next = firstFinancePath(permissionsAnywhere);
  const target =
    next && next !== '/finance' ? workspaceHref(context.organization.slug, next) : null;
  useEffect(() => {
    if (target) router.replace(target);
  }, [router, target]);
  if (target) return null;
  return (
    <EmptyState
      icon={FileText}
      title="No access to demands"
      description="Ask an administrator for the “View invoices and demands” permission."
    />
  );
}

function Demands() {
  const { context } = useWorkspace();
  const router = useRouter();
  const slug = context.organization.slug;
  const orgId = context.organization.id;
  const overdueId = useId();

  const [q, setQ] = useState('');
  const [status, setStatus] = useState<InvoiceStatus[]>([]);
  const [projectId, setProjectId] = useState(ALL_PROJECTS);
  const [overdue, setOverdue] = useState(false);
  const [pageSize, setPageSize] = useState(25);
  const appliedQ = q.length >= MIN_QUERY ? q : undefined;
  const filters = useMemo<InvoiceFilters>(
    () => ({
      q: appliedQ,
      status,
      overdue,
      projectId: projectId === ALL_PROJECTS ? undefined : projectId,
    }),
    [appliedQ, status, overdue, projectId],
  );
  const invoices = useInvoices(orgId, filters, pageSize);
  const pager = useCursorPager(invoices, EMPTY);
  const filtered = Boolean(appliedQ) || status.length > 0 || overdue || projectId !== ALL_PROJECTS;
  const resetFilters = () => {
    setQ('');
    setStatus([]);
    setOverdue(false);
    setProjectId(ALL_PROJECTS);
    pager.reset();
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Demands"
        description="Demand letters raised on bookings. Raise new demands from a booking’s Account card."
      />
      <DataTable
        caption="Demands, newest first"
        columns={columns}
        data={pager.rows}
        getRowId={(i) => i.id}
        enableSorting={false}
        pagination={false}
        isLoading={invoices.isPending || invoices.isPlaceholderData}
        onRowClick={(i) => {
          router.push(workspaceHref(slug, `/finance/invoices/${i.id}`));
        }}
        error={
          invoices.isError
            ? {
                message: errorText(invoices.error, 'Could not load demands.'),
                onRetry: () => void invoices.refetch(),
              }
            : null
        }
        toolbar={
          <DataTableToolbar onReset={filtered ? resetFilters : undefined}>
            <SearchInput
              value={q}
              onChange={(value) => {
                setQ(value);
                pager.reset();
              }}
              placeholder="Demand no., booking or customer"
              aria-label="Search demands"
              className="sm:w-72"
            />
            <ProjectFilter
              value={projectId}
              onChange={(value) => {
                setProjectId(value);
                pager.reset();
              }}
            />
            <FilterDropdown
              label="Status"
              options={statusOptions}
              selected={status}
              onChange={(next) => {
                setStatus(next as InvoiceStatus[]);
                pager.reset();
              }}
            />
            <div className="flex items-center gap-2 text-[13px]">
              <Checkbox
                id={overdueId}
                checked={overdue}
                onCheckedChange={(v) => {
                  setOverdue(v === true);
                  pager.reset();
                }}
              />
              <label htmlFor={overdueId}>Overdue only</label>
            </div>
          </DataTableToolbar>
        }
        emptyState={
          filtered ? (
            <EmptyState
              icon={SearchX}
              title="No demands match"
              description="Try a different search or filter."
              action={
                <Button variant="outline" onClick={resetFilters}>
                  Clear filters
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={FileText}
              title="No demands yet"
              description="Open a confirmed booking and use “Raise demand” on its Account card."
              action={
                <Button asChild variant="outline">
                  <Link href={workspaceHref(slug, '/bookings')}>Go to bookings</Link>
                </Button>
              }
            />
          )
        }
        footer={
          pager.rows.length > 0 && !invoices.isError ? (
            <DataTablePagination
              pageSize={pageSize}
              onPageSizeChange={(size) => {
                setPageSize(size);
                pager.reset();
              }}
              hasPrevious={pager.hasPrevious}
              hasNext={pager.hasNext}
              onPrevious={pager.previous}
              onNext={() => {
                void pager.next();
              }}
              isLoading={invoices.isFetchingNextPage || invoices.isPlaceholderData}
              pageLabel={`Page ${String(pager.current + 1)}`}
              summary={`Demands ${String(pager.firstRow)}–${String(pager.firstRow + pager.rows.length - 1)}`}
            />
          ) : undefined
        }
      />
    </div>
  );
}
