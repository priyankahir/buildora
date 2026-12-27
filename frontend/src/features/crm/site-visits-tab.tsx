'use client';

import { MapPinned } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  CRM_LABELS,
  SITE_VISIT_STATUSES,
  type SiteVisitDto,
  type SiteVisitStatus,
} from '@buildora/shared';
import { DataTableLoadMore } from '@/components/shared/data-table/data-table-pagination';
import { FilterDropdown, type FilterOption } from '@/components/shared/filter-dropdown';
import { EmptyState, ErrorState, TableSkeleton } from '@/components/shared/states';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useSiteVisits } from './api';
import { errorText } from './errors';
import { Segmented } from './follow-ups-tab';
import { SiteVisitItem } from './items';
import { useCrmAccess } from './permissions';
import { SiteVisitUpdateDialog, type SiteVisitAction } from './work-dialogs';

const EMPTY: SiteVisitDto[] = [];

const statusOptions: FilterOption[] = SITE_VISIT_STATUSES.map((s) => ({
  value: s,
  label: CRM_LABELS.siteVisitStatus[s],
}));

export interface SiteVisitView {
  /** "upcoming" = scheduled visits from now on; "all" = any time, filter by status. */
  view: 'upcoming' | 'all';
  status: SiteVisitStatus[];
}

/** Site visits (upcoming first), with completed / no-show / cancel / reschedule. */
export function SiteVisitsTab({
  view,
  onViewChange,
  projectId,
}: {
  view: SiteVisitView;
  onViewChange: (view: SiteVisitView) => void;
  projectId: string | null;
}) {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const access = useCrmAccess();
  const upcoming = view.view === 'upcoming';
  const visits = useSiteVisits(orgId, {
    projectId: projectId ?? undefined,
    upcoming,
    status: upcoming ? ['SCHEDULED'] : view.status,
  });
  const rows = useMemo(() => visits.data?.pages.flatMap((p) => p.data) ?? EMPTY, [visits.data]);
  const [action, setAction] = useState<{ id: string; mode: SiteVisitAction } | null>(null);
  const selected = action ? (rows.find((r) => r.id === action.id) ?? null) : null;
  const busy = visits.isPending || visits.isPlaceholderData;

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <Segmented
          label="Which site visits"
          value={view.view}
          options={[
            { value: 'upcoming', label: 'Upcoming' },
            { value: 'all', label: 'All' },
          ]}
          onChange={(next) => {
            onViewChange({ ...view, view: next });
          }}
        />
        {!upcoming ? (
          <FilterDropdown
            label="Status"
            options={statusOptions}
            selected={view.status}
            onChange={(status) => {
              onViewChange({ ...view, status: status as SiteVisitStatus[] });
            }}
          />
        ) : null}
      </div>

      <div className="overflow-hidden rounded-lg border bg-card">
        {visits.isError ? (
          <ErrorState
            message={errorText(visits.error, 'Could not load site visits.')}
            onRetry={() => void visits.refetch()}
          />
        ) : busy && rows.length === 0 ? (
          <TableSkeleton columns={3} rows={4} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={MapPinned}
            title={upcoming ? 'No upcoming site visits' : 'No site visits found'}
            description={
              upcoming
                ? 'Schedule a visit from a lead’s page when the customer is ready.'
                : undefined
            }
          />
        ) : (
          <ul
            className={cn('divide-y', busy && 'opacity-60 transition-opacity')}
            aria-busy={busy || undefined}
            aria-label="Site visits"
          >
            {rows.map((v) => (
              <SiteVisitItem
                key={v.id}
                visit={v}
                showLead
                canAct={access.inProject(v.lead.projectId, 'crm.site_visit.manage')}
                onAction={(mode) => {
                  setAction({ id: v.id, mode });
                }}
              />
            ))}
          </ul>
        )}
        {rows.length > 0 && !visits.isError && !visits.isPlaceholderData ? (
          <div className="border-t px-4 py-2.5">
            <DataTableLoadMore
              hasMore={Boolean(visits.hasNextPage)}
              onLoadMore={() => {
                void visits.fetchNextPage();
              }}
              isLoading={visits.isFetchingNextPage}
              summary={`Showing ${formatNumber(rows.length)} ${rows.length === 1 ? 'visit' : 'visits'}`}
              label="Load more visits"
            />
          </div>
        ) : null}
      </div>

      <SiteVisitUpdateDialog
        visit={selected}
        mode={action?.mode ?? 'COMPLETED'}
        onClose={() => {
          setAction(null);
        }}
      />
    </div>
  );
}
