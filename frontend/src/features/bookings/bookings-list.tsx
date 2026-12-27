'use client';

import { Handshake, SearchX } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import {
  BOOKING_LABELS,
  BOOKING_STATUSES,
  type BookingStatus,
  type BookingSummaryDto,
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useNow } from '@/features/crm/time';
import { useProjects } from '@/features/projects/api';
import { useCanSomewhere } from '@/features/projects/permissions';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { formatDate, formatMoney } from '@/lib/format';
import { useBookings, type BookingFilters } from './api';
import { BookingStatusBadge } from './badges';
import { errorText } from './errors';

/** "4 h 12 min left", "12 min left" or "Ran out" for a hold. */
export function holdTimeLeft(expiresAt: string, now: number): string {
  const ms = new Date(expiresAt).getTime() - now;
  if (ms <= 0) return 'Ran out';
  const minutes = Math.ceil(ms / 60_000);
  if (minutes < 60) return `${String(minutes)} min left`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${String(hours)} h ${String(minutes % 60)} min left`;
  return `${String(Math.floor(hours / 24))} days left`;
}

function NumberCell({ booking }: { booking: BookingSummaryDto }) {
  const { context } = useWorkspace();
  return (
    <Link
      href={workspaceHref(context.organization.slug, `/bookings/${booking.id}`)}
      onClick={(e) => {
        e.stopPropagation();
      }}
      className="font-mono text-xs font-medium whitespace-nowrap hover:text-primary hover:underline focus-visible:underline focus-visible:outline-none"
    >
      {booking.bookingNumber}
    </Link>
  );
}

/** Hold expiry for holds, confirmation date for sold bookings. */
function WhenCell({ booking }: { booking: BookingSummaryDto }) {
  const { context } = useWorkspace();
  const now = useNow();
  if (booking.status === 'ON_HOLD' && booking.holdExpiresAt) {
    const left = holdTimeLeft(booking.holdExpiresAt, now);
    return (
      <span className="text-[13px] whitespace-nowrap text-warning-text">
        {left}
        <span className="block text-xs text-muted-foreground">
          until{' '}
          {formatDate(booking.holdExpiresAt, {
            timeZone: context.settings.timeZone,
            withTime: true,
          })}
        </span>
      </span>
    );
  }
  return (
    <span className="whitespace-nowrap">
      {formatDate(booking.confirmedAt ?? booking.createdAt, {
        timeZone: context.settings.timeZone,
      })}
    </span>
  );
}

const helper = dataTableColumns<BookingSummaryDto>();
const columns = helper.columns([
  helper.accessor('bookingNumber', {
    header: 'Booking',
    cell: (info) => <NumberCell booking={info.row.original} />,
  }),
  helper.display({
    id: 'unit',
    header: 'Unit',
    cell: (info) => {
      const b = info.row.original;
      return (
        <span className="whitespace-nowrap">
          <span className="font-medium">{b.unit.unitNumber}</span>
          <span className="block text-xs text-muted-foreground">
            {b.unit.buildingName} · {b.project.code}
          </span>
        </span>
      );
    },
  }),
  helper.display({
    id: 'customer',
    header: 'Customer',
    cell: (info) => {
      const c = info.row.original.customer;
      return (
        <span className="min-w-36">
          <span className="block font-medium">{c.fullName}</span>
          <span className="block font-mono text-xs text-muted-foreground">{c.customerCode}</span>
        </span>
      );
    },
  }),
  helper.accessor('status', {
    header: 'Status',
    cell: (info) => <BookingStatusBadge status={info.getValue()} />,
  }),
  helper.accessor('agreementValue', {
    header: 'Agreement value',
    cell: (info) => (
      <span className="whitespace-nowrap tabular-nums">{formatMoney(info.getValue())}</span>
    ),
    meta: { headerClassName: 'text-right', cellClassName: 'text-right' },
  }),
  helper.display({
    id: 'when',
    header: 'Hold / confirmed',
    cell: (info) => <WhenCell booking={info.row.original} />,
    meta: { headerClassName: 'hidden md:table-cell', cellClassName: 'hidden md:table-cell' },
  }),
]);

const statusOptions = BOOKING_STATUSES.map((s) => ({
  value: s,
  label: BOOKING_LABELS.bookingStatus[s],
}));
const EMPTY_ROWS: BookingSummaryDto[] = [];
const DEFAULT_PAGE_SIZE = 25;
const MIN_QUERY = 2;
const ALL_PROJECTS = 'all';

/** Bookings across the projects the member may see (newest first, cursor pages). */
export function BookingsList() {
  const { context } = useWorkspace();
  const router = useRouter();
  const slug = context.organization.slug;
  const orgId = context.organization.id;
  const canView = useCanSomewhere('booking.view');

  const [q, setQ] = useState('');
  const [status, setStatus] = useState<BookingStatus[]>([]);
  const [projectId, setProjectId] = useState(ALL_PROJECTS);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [pageIndex, setPageIndex] = useState(0);
  const appliedQ = q.length >= MIN_QUERY ? q : undefined;
  const filters = useMemo<BookingFilters>(
    () => ({ q: appliedQ, status, projectId: projectId === ALL_PROJECTS ? undefined : projectId }),
    [appliedQ, status, projectId],
  );
  const bookings = useBookings(orgId, filters, pageSize, canView);
  const projects = useProjects(orgId);

  const pages = bookings.data?.pages;
  const loadedPages = pages?.length ?? 0;
  const current = Math.min(pageIndex, Math.max(loadedPages - 1, 0));
  const rows = pages?.[current]?.data ?? EMPTY_ROWS;
  const firstRow = (pages?.slice(0, current) ?? []).reduce((n, p) => n + p.data.length, 0) + 1;
  const hasNext = current + 1 < loadedPages || Boolean(bookings.hasNextPage);

  const goNext = async () => {
    if (current + 1 < loadedPages) {
      setPageIndex(current + 1);
      return;
    }
    const result = await bookings.fetchNextPage();
    if (!result.isError && (result.data?.pages.length ?? 0) > current + 1) {
      setPageIndex(current + 1);
    }
  };

  const filtered = Boolean(appliedQ) || status.length > 0 || projectId !== ALL_PROJECTS;
  const resetFilters = () => {
    setQ('');
    setStatus([]);
    setProjectId(ALL_PROJECTS);
    setPageIndex(0);
  };

  if (!canView) {
    return (
      <div className="space-y-6">
        <PageHeader title="Bookings" />
        <EmptyState
          icon={Handshake}
          title="No access to bookings"
          description="Ask an administrator for the “View bookings” permission."
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Bookings"
        description="Holds, confirmed sales, agreements and registrations. Put a unit on hold from its project’s inventory."
      />

      <DataTable
        caption="Bookings, newest first"
        columns={columns}
        data={rows}
        getRowId={(b) => b.id}
        enableSorting={false}
        pagination={false}
        isLoading={bookings.isPending || bookings.isPlaceholderData}
        onRowClick={(b) => {
          router.push(workspaceHref(slug, `/bookings/${b.id}`));
        }}
        error={
          bookings.isError
            ? {
                message: errorText(bookings.error, 'Could not load bookings.'),
                onRetry: () => void bookings.refetch(),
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
              placeholder="Booking no., customer or unit"
              aria-label="Search bookings"
              className="sm:w-72"
            />
            <Select
              value={projectId}
              onValueChange={(value) => {
                setProjectId(value);
                setPageIndex(0);
              }}
            >
              <SelectTrigger aria-label="Project" className="w-full sm:w-48">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_PROJECTS}>All projects</SelectItem>
                {(projects.data?.data ?? []).map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FilterDropdown
              label="Status"
              options={statusOptions}
              selected={status}
              onChange={(next) => {
                setStatus(next as BookingStatus[]);
                setPageIndex(0);
              }}
            />
          </DataTableToolbar>
        }
        emptyState={
          filtered ? (
            <EmptyState
              icon={SearchX}
              title="No bookings match"
              description="Try a different search or filter."
              action={
                <Button variant="outline" onClick={resetFilters}>
                  Clear filters
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={Handshake}
              title="No bookings yet"
              description="Open a project, choose an available unit and put it on hold for a customer to start a booking."
              action={
                <Button asChild variant="outline">
                  <Link href={workspaceHref(slug, '/projects')}>Go to projects</Link>
                </Button>
              }
            />
          )
        }
        footer={
          rows.length > 0 && !bookings.isError ? (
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
              isLoading={bookings.isFetchingNextPage || bookings.isPlaceholderData}
              pageLabel={`Page ${String(current + 1)}`}
              summary={`Bookings ${String(firstRow)}–${String(firstRow + rows.length - 1)}`}
            />
          ) : undefined
        }
      />
    </div>
  );
}
