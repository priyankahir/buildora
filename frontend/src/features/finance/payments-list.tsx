'use client';

import { Banknote, SearchX } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import {
  FINANCE_LABELS,
  PAYMENT_STATUSES,
  type PaymentStatus,
  type PaymentSummaryDto,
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
import { useCanSomewhere } from '@/features/projects/permissions';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { formatDate, formatMoney } from '@/lib/format';
import { usePayments, type PaymentFilters } from './api';
import { PaymentStatusBadge } from './badges';
import { errorText } from './errors';
import { useCursorPager } from './pager';
import { ALL_PROJECTS, ProjectFilter } from './project-filter';

const day = (d: string | null) => formatDate(d ? `${d}T00:00:00Z` : null, { timeZone: 'UTC' });

function NumberCell({ payment }: { payment: PaymentSummaryDto }) {
  const { context } = useWorkspace();
  return (
    <Link
      href={workspaceHref(context.organization.slug, `/finance/payments/${payment.id}`)}
      onClick={(e) => {
        e.stopPropagation();
      }}
      className="font-mono text-xs font-medium whitespace-nowrap hover:text-primary hover:underline focus-visible:underline focus-visible:outline-none"
    >
      {payment.paymentNumber}
    </Link>
  );
}

const helper = dataTableColumns<PaymentSummaryDto>();
const columns = helper.columns([
  helper.accessor('paymentNumber', {
    header: 'Payment',
    cell: (info) => <NumberCell payment={info.row.original} />,
  }),
  helper.display({
    id: 'customer',
    header: 'Customer / booking',
    cell: (info) => {
      const p = info.row.original;
      return (
        <span className="min-w-36">
          <span className="block font-medium">{p.customer.fullName}</span>
          <span className="block font-mono text-xs text-muted-foreground">
            {p.booking.bookingNumber} · {p.project.code}
          </span>
        </span>
      );
    },
  }),
  helper.accessor('paymentDate', {
    header: 'Date',
    cell: (info) => <span className="whitespace-nowrap">{day(info.getValue())}</span>,
  }),
  helper.accessor('mode', {
    header: 'Mode',
    cell: (info) => (
      <span className="whitespace-nowrap">
        {FINANCE_LABELS.paymentMode[info.getValue()]}
        {info.row.original.referenceNumber ? (
          <span className="block text-xs text-muted-foreground">
            {info.row.original.referenceNumber}
          </span>
        ) : null}
      </span>
    ),
    meta: { headerClassName: 'hidden md:table-cell', cellClassName: 'hidden md:table-cell' },
  }),
  helper.accessor('amount', {
    header: 'Amount',
    cell: (info) => (
      <span className="whitespace-nowrap tabular-nums">{formatMoney(info.getValue())}</span>
    ),
    meta: { headerClassName: 'text-right', cellClassName: 'text-right' },
  }),
  helper.accessor('status', {
    header: 'Status',
    cell: (info) => (
      <span className="whitespace-nowrap">
        <PaymentStatusBadge status={info.getValue()} />
        {info.row.original.receiptNumber ? (
          <span className="block font-mono text-xs text-muted-foreground">
            {info.row.original.receiptNumber}
          </span>
        ) : null}
      </span>
    ),
  }),
]);

const statusOptions = PAYMENT_STATUSES.map((s) => ({
  value: s,
  label: FINANCE_LABELS.paymentStatus[s],
}));
const EMPTY: PaymentSummaryDto[] = [];
const MIN_QUERY = 2;

/** Payments received across the projects the member may see, newest first. */
export function PaymentsList() {
  const { context } = useWorkspace();
  const router = useRouter();
  const slug = context.organization.slug;
  const orgId = context.organization.id;
  const canView = useCanSomewhere('finance.payment.view');

  const [q, setQ] = useState('');
  const [status, setStatus] = useState<PaymentStatus[]>([]);
  const [projectId, setProjectId] = useState(ALL_PROJECTS);
  const [pageSize, setPageSize] = useState(25);
  const appliedQ = q.length >= MIN_QUERY ? q : undefined;
  const filters = useMemo<PaymentFilters>(
    () => ({ q: appliedQ, status, projectId: projectId === ALL_PROJECTS ? undefined : projectId }),
    [appliedQ, status, projectId],
  );
  const payments = usePayments(orgId, filters, pageSize, canView);
  const pager = useCursorPager(payments, EMPTY);
  const filtered = Boolean(appliedQ) || status.length > 0 || projectId !== ALL_PROJECTS;
  const resetFilters = () => {
    setQ('');
    setStatus([]);
    setProjectId(ALL_PROJECTS);
    pager.reset();
  };

  if (!canView) {
    return (
      <EmptyState
        icon={Banknote}
        title="No access to payments"
        description="Ask an administrator for the “View payments” permission."
      />
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Payments"
        description="Money received from customers. Record new payments from a booking’s Account card."
      />
      <DataTable
        caption="Payments, newest first"
        columns={columns}
        data={pager.rows}
        getRowId={(p) => p.id}
        enableSorting={false}
        pagination={false}
        isLoading={payments.isPending || payments.isPlaceholderData}
        onRowClick={(p) => {
          router.push(workspaceHref(slug, `/finance/payments/${p.id}`));
        }}
        error={
          payments.isError
            ? {
                message: errorText(payments.error, 'Could not load payments.'),
                onRetry: () => void payments.refetch(),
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
              placeholder="Payment no., reference or customer"
              aria-label="Search payments"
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
                setStatus(next as PaymentStatus[]);
                pager.reset();
              }}
            />
          </DataTableToolbar>
        }
        emptyState={
          filtered ? (
            <EmptyState
              icon={SearchX}
              title="No payments match"
              description="Try a different search or filter."
              action={
                <Button variant="outline" onClick={resetFilters}>
                  Clear filters
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={Banknote}
              title="No payments yet"
              description="Open a confirmed booking and use “Record payment” on its Account card."
              action={
                <Button asChild variant="outline">
                  <Link href={workspaceHref(slug, '/bookings')}>Go to bookings</Link>
                </Button>
              }
            />
          )
        }
        footer={
          pager.rows.length > 0 && !payments.isError ? (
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
              isLoading={payments.isFetchingNextPage || payments.isPlaceholderData}
              pageLabel={`Page ${String(pager.current + 1)}`}
              summary={`Payments ${String(pager.firstRow)}–${String(pager.firstRow + pager.rows.length - 1)}`}
            />
          ) : undefined
        }
      />
    </div>
  );
}
