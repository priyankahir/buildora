'use client';

import { AlertTriangle, Plus, SearchX, UserRoundSearch } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, type ReactNode } from 'react';
import {
  CRM_LABELS,
  LEAD_STATUSES,
  type LeadDto,
  type LeadFollowUpFilter,
  type LeadStatus,
} from '@buildora/shared';
import { workspaceHref } from '@/components/layout/navigation';
import { DataTable, dataTableColumns } from '@/components/shared/data-table/data-table';
import { DataTableLoadMore } from '@/components/shared/data-table/data-table-pagination';
import { DataTableToolbar } from '@/components/shared/data-table/data-table-toolbar';
import { FilterDropdown, type FilterOption } from '@/components/shared/filter-dropdown';
import { SearchInput } from '@/components/shared/search-input';
import { EmptyState, ErrorState, TableSkeleton } from '@/components/shared/states';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { useIsMobile } from '@/hooks/use-mobile';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useAssignableMembers, useLeadSources, useLeads, type LeadFilters } from './api';
import { LeadStatusBadge } from './badges';
import { errorText } from './errors';
import { formatBudget } from './format';
import { isOpenLead, useCrmAccess } from './permissions';
import { dueState, formatDateTime, formatWhen, useNow, useOrgTimeZone } from './time';

const ANY = 'any';
const EMPTY_LEADS: LeadDto[] = [];

const statusOptions: FilterOption[] = LEAD_STATUSES.map((s) => ({
  value: s,
  label: CRM_LABELS.leadStatus[s],
}));

const FOLLOW_UP_OPTIONS: { value: LeadFollowUpFilter; label: string }[] = [
  { value: 'overdue', label: 'Overdue' },
  { value: 'today', label: 'Due today' },
  { value: 'upcoming', label: 'Upcoming' },
  { value: 'none', label: 'None scheduled' },
];

function LeadName({ lead }: { lead: LeadDto }) {
  const { context } = useWorkspace();
  return (
    <div className="min-w-40">
      <Link
        href={workspaceHref(context.organization.slug, `/crm/leads/${lead.id}`)}
        // The whole row opens the lead (keyboard: Enter on the row); the link is for
        // middle-click / "open in new tab" and screen-reader link lists.
        tabIndex={-1}
        onClick={(e) => {
          e.stopPropagation();
        }}
        className="font-medium hover:text-primary hover:underline"
      >
        {lead.fullName}
      </Link>
      <div className="text-xs text-muted-foreground tabular-nums">
        {lead.phone}
        {lead.city ? ` · ${lead.city}` : ''}
      </div>
    </div>
  );
}

/** Next follow-up time, flagged when overdue or due today (icon + words, not colour alone). */
function NextFollowUp({ lead }: { lead: LeadDto }) {
  const now = useNow();
  const timeZone = useOrgTimeZone();
  if (!lead.nextFollowUpAt) {
    return (
      <span className="text-muted-foreground">{isOpenLead(lead) ? 'None scheduled' : '—'}</span>
    );
  }
  const state = dueState(lead.nextFollowUpAt, now, timeZone);
  return (
    <div className="whitespace-nowrap">
      <time
        dateTime={lead.nextFollowUpAt}
        title={formatDateTime(lead.nextFollowUpAt, timeZone)}
        className={cn(state === 'overdue' && 'font-medium text-danger-text')}
      >
        {formatWhen(lead.nextFollowUpAt, now, timeZone)}
      </time>
      {state === 'overdue' ? (
        <div className="flex items-center gap-1 text-xs font-medium text-danger-text">
          <AlertTriangle aria-hidden className="size-3" /> Overdue
        </div>
      ) : state === 'today' ? (
        <div className="text-xs font-medium text-warning-text">Due today</div>
      ) : null}
    </div>
  );
}

const helper = dataTableColumns<LeadDto>();
const columns = helper.columns([
  helper.accessor('fullName', {
    header: 'Lead',
    cell: (info) => <LeadName lead={info.row.original} />,
  }),
  helper.accessor('status', {
    header: 'Status',
    cell: (info) => <LeadStatusBadge status={info.getValue()} />,
  }),
  helper.accessor((l) => l.project?.name ?? null, {
    id: 'project',
    header: 'Project',
    cell: (info) => info.getValue() ?? <span className="text-muted-foreground">—</span>,
  }),
  helper.accessor((l) => l.budgetMax ?? l.budgetMin, {
    id: 'budget',
    header: 'Budget',
    meta: { align: 'right' },
    cell: (info) => (
      <span className="whitespace-nowrap">
        {formatBudget(info.row.original, { compact: true })}
      </span>
    ),
  }),
  helper.accessor((l) => l.assignedTo?.name ?? null, {
    id: 'assignee',
    header: 'Assigned to',
    cell: (info) => info.getValue() ?? <span className="text-muted-foreground">Unassigned</span>,
  }),
  helper.accessor('nextFollowUpAt', {
    header: 'Next follow-up',
    cell: (info) => <NextFollowUp lead={info.row.original} />,
  }),
  helper.accessor((l) => l.source?.name ?? null, {
    id: 'source',
    header: 'Source',
    cell: (info) => info.getValue() ?? <span className="text-muted-foreground">—</span>,
  }),
]);

/** Phones: one card per lead with the essentials (tables do not fit 360px). */
function LeadCards({ rows, slug }: { rows: LeadDto[]; slug: string }) {
  return (
    <ul className="divide-y" aria-label="Leads">
      {rows.map((lead) => (
        <li key={lead.id}>
          <Link
            href={workspaceHref(slug, `/crm/leads/${lead.id}`)}
            className="flex flex-col gap-1.5 px-4 py-3 transition-colors hover:bg-muted/50 focus-visible:bg-accent focus-visible:outline-none"
          >
            <span className="flex items-start justify-between gap-2">
              <span className="min-w-0">
                <span className="block truncate font-medium">{lead.fullName}</span>
                <span className="block text-xs text-muted-foreground tabular-nums">
                  {lead.phone}
                  {lead.project ? ` · ${lead.project.name}` : ''}
                </span>
              </span>
              <LeadStatusBadge status={lead.status} />
            </span>
            <span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <span>{lead.assignedTo ? lead.assignedTo.name : 'Unassigned'}</span>
              <span className="text-foreground">
                <NextFollowUp lead={lead} />
              </span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** The leads list with server-side filters and "Load more" (newest first). */
export function LeadsTab({
  filters,
  projectId,
  onFiltersChange,
  onCreate,
}: {
  filters: LeadFilters;
  /** Project chosen at the top of the CRM page (applies to the summary too). */
  projectId: string | null;
  onFiltersChange: (filters: LeadFilters) => void;
  onCreate: (() => void) | null;
}) {
  const { context } = useWorkspace();
  const router = useRouter();
  const isMobile = useIsMobile();
  const orgId = context.organization.id;
  const slug = context.organization.slug;
  const access = useCrmAccess();
  const sources = useLeadSources(orgId);
  const canListMembers = access.anywhere('crm.lead.assign') || access.anywhere('crm.lead.create');
  const members = useAssignableMembers(orgId, projectId, canListMembers);

  const q = filters.q && filters.q.length >= 2 ? filters.q : undefined;
  const leads = useLeads(orgId, { ...filters, q, projectId: projectId ?? undefined });
  const rows = useMemo(() => leads.data?.pages.flatMap((p) => p.data) ?? EMPTY_LEADS, [leads.data]);

  const filtersActive = Boolean(
    filters.q || filters.status?.length || filters.sourceId || filters.assignee || filters.followUp,
  );
  const reset = () => {
    onFiltersChange({});
  };
  const set = (patch: Partial<LeadFilters>) => {
    onFiltersChange({ ...filters, ...patch });
  };

  const memberOptions = (members.data ?? []).filter((m) => m.id !== access.memberId);
  const assigneeLabel =
    filters.assignee && filters.assignee !== 'me' && filters.assignee !== 'unassigned'
      ? (memberOptions.find((m) => m.id === filters.assignee)?.name ?? 'Selected member')
      : null;

  const toolbar = (
    <DataTableToolbar onReset={filtersActive ? reset : undefined}>
      <SearchInput
        value={filters.q ?? ''}
        onChange={(value) => {
          set({ q: value || undefined });
        }}
        placeholder="Search name, phone or email"
        aria-label="Search leads"
        className="sm:w-60"
      />
      <FilterDropdown
        label="Status"
        options={statusOptions}
        selected={filters.status ?? []}
        onChange={(selected) => {
          set({ status: selected.length > 0 ? (selected as LeadStatus[]) : undefined });
        }}
      />
      <Select
        value={filters.assignee ?? ANY}
        onValueChange={(v) => {
          set({ assignee: v === ANY ? undefined : v });
        }}
      >
        <SelectTrigger className="w-full sm:w-44" aria-label="Filter by assignee">
          <SelectValue>
            {filters.assignee === 'me'
              ? 'Assigned to me'
              : filters.assignee === 'unassigned'
                ? 'Unassigned'
                : (assigneeLabel ?? 'Anyone')}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ANY}>Anyone</SelectItem>
          <SelectItem value="me">Assigned to me</SelectItem>
          <SelectItem value="unassigned">Unassigned</SelectItem>
          {memberOptions.length > 0 ? <SelectSeparator /> : null}
          {memberOptions.map((m) => (
            <SelectItem key={m.id} value={m.id}>
              {m.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select
        value={filters.followUp ?? ANY}
        onValueChange={(v) => {
          set({ followUp: v === ANY ? undefined : (v as LeadFollowUpFilter) });
        }}
      >
        <SelectTrigger className="w-full sm:w-40" aria-label="Filter by follow-up">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ANY}>Any follow-up</SelectItem>
          {FOLLOW_UP_OPTIONS.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select
        value={filters.sourceId ?? ANY}
        onValueChange={(v) => {
          set({ sourceId: v === ANY ? undefined : v });
        }}
        disabled={sources.isPending}
      >
        <SelectTrigger className="w-full sm:w-40" aria-label="Filter by source">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ANY}>All sources</SelectItem>
          {(sources.data ?? []).map((s) => (
            <SelectItem key={s.id} value={s.id}>
              {s.isActive ? s.name : `${s.name} (inactive)`}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </DataTableToolbar>
  );

  const emptyState = filtersActive ? (
    <EmptyState
      icon={SearchX}
      title="No leads match these filters"
      description="Try another search or clear the filters."
      action={
        <Button variant="outline" onClick={reset}>
          Clear filters
        </Button>
      }
    />
  ) : (
    <EmptyState
      icon={UserRoundSearch}
      title={projectId ? 'No leads for this project yet' : 'No leads yet'}
      description="Every enquiry — walk-in, call, website or channel partner — starts here."
      action={
        onCreate ? (
          <Button onClick={onCreate}>
            <Plus aria-hidden /> New lead
          </Button>
        ) : undefined
      }
    />
  );

  const loaded = rows.length;
  const footer: ReactNode =
    loaded > 0 && !leads.isError && !leads.isPlaceholderData ? (
      <DataTableLoadMore
        hasMore={Boolean(leads.hasNextPage)}
        onLoadMore={() => {
          void leads.fetchNextPage();
        }}
        isLoading={leads.isFetchingNextPage}
        summary={`Showing ${formatNumber(loaded)} ${loaded === 1 ? 'lead' : 'leads'}${
          leads.hasNextPage ? '' : ' (all)'
        }`}
        label="Load more leads"
      />
    ) : null;
  const error = leads.isError
    ? {
        message: errorText(leads.error, 'Could not load leads.'),
        onRetry: () => void leads.refetch(),
      }
    : null;
  const busy = leads.isPending || leads.isPlaceholderData;

  if (isMobile) {
    return (
      <div className="overflow-hidden rounded-lg border bg-card">
        <div className="border-b p-3">{toolbar}</div>
        {error ? (
          <ErrorState message={error.message} onRetry={error.onRetry} />
        ) : busy && loaded === 0 ? (
          <TableSkeleton columns={2} />
        ) : loaded === 0 ? (
          emptyState
        ) : (
          <div
            className={cn(busy && 'opacity-60 transition-opacity')}
            aria-busy={busy || undefined}
          >
            <LeadCards rows={rows} slug={slug} />
          </div>
        )}
        {footer ? <div className="border-t px-4 py-2.5">{footer}</div> : null}
      </div>
    );
  }

  return (
    <DataTable
      caption="Leads, newest first"
      columns={columns}
      data={rows}
      getRowId={(l) => l.id}
      // The server filters, orders (newest first) and pages; sorting one page here would mislead.
      enableSorting={false}
      pagination={false}
      isLoading={busy}
      error={error}
      onRowClick={(lead) => {
        router.push(workspaceHref(slug, `/crm/leads/${lead.id}`));
      }}
      toolbar={toolbar}
      emptyState={emptyState}
      footer={footer}
    />
  );
}
