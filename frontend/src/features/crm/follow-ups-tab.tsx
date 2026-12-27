'use client';

import { CalendarCheck2, Info } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  CRM_LABELS,
  FOLLOW_UP_STATUSES,
  type FollowUpDto,
  type FollowUpStatus,
} from '@buildora/shared';
import { DataTableLoadMore } from '@/components/shared/data-table/data-table-pagination';
import { EmptyState, ErrorState, TableSkeleton } from '@/components/shared/states';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useFollowUps, type FollowUpFilters } from './api';
import { errorText } from './errors';
import { FollowUpItem } from './items';
import { useCrmAccess } from './permissions';
import { CompleteFollowUpDialog, type FollowUpAction } from './work-dialogs';

const EMPTY: FollowUpDto[] = [];
const ALL_DUE = 'all';

const DUE_OPTIONS: { value: NonNullable<FollowUpFilters['due']>; label: string }[] = [
  { value: 'overdue', label: 'Overdue' },
  { value: 'today', label: 'Due today' },
  { value: 'upcoming', label: 'Upcoming' },
];

/** Two-option switch (e.g. Mine / All) as pressed buttons. */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="inline-flex rounded-lg border bg-muted/40 p-0.5"
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => {
            onChange(o.value);
          }}
          className={cn(
            'h-7 rounded-md px-3 text-[13px] font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            value === o.value
              ? 'bg-card text-foreground shadow-sm'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Follow-up work queue: mine or everyone's, by due date, with Done / Cancel. */
export function FollowUpsTab({
  filters,
  onFiltersChange,
  projectScoped,
}: {
  filters: FollowUpFilters;
  onFiltersChange: (filters: FollowUpFilters) => void;
  /** A project is chosen at the top of the page (follow-ups are not filtered by project). */
  projectScoped: boolean;
}) {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const access = useCrmAccess();
  const followUps = useFollowUps(orgId, filters);
  const rows = useMemo(
    () => followUps.data?.pages.flatMap((p) => p.data) ?? EMPTY,
    [followUps.data],
  );
  const [action, setAction] = useState<{ id: string; mode: FollowUpAction } | null>(null);
  // Looked up in the current rows so the dialog always works on the latest copy.
  const selected = action ? (rows.find((r) => r.id === action.id) ?? null) : null;
  const busy = followUps.isPending || followUps.isPlaceholderData;
  const filtered = filters.status !== 'PENDING' || filters.due !== undefined;

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <Segmented
          label="Whose follow-ups"
          value={filters.scope}
          options={[
            { value: 'mine', label: 'Mine' },
            { value: 'all', label: 'Everyone’s' },
          ]}
          onChange={(scope) => {
            onFiltersChange({ ...filters, scope });
          }}
        />
        <Select
          value={filters.status}
          onValueChange={(v) => {
            const status = v as FollowUpStatus;
            onFiltersChange({
              ...filters,
              status,
              due: status === 'PENDING' ? filters.due : undefined,
            });
          }}
        >
          <SelectTrigger className="w-full sm:w-36" aria-label="Follow-up status">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {FOLLOW_UP_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {CRM_LABELS.followUpStatus[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {filters.status === 'PENDING' ? (
          <Select
            value={filters.due ?? ALL_DUE}
            onValueChange={(v) => {
              onFiltersChange({
                ...filters,
                due: v === ALL_DUE ? undefined : (v as FollowUpFilters['due']),
              });
            }}
          >
            <SelectTrigger className="w-full sm:w-36" aria-label="Due">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_DUE}>Any time</SelectItem>
              {DUE_OPTIONS.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}
        {projectScoped ? (
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Info aria-hidden className="size-3.5" /> Follow-ups are listed for all projects.
          </p>
        ) : null}
      </div>

      <div className="overflow-hidden rounded-lg border bg-card">
        {followUps.isError ? (
          <ErrorState
            message={errorText(followUps.error, 'Could not load follow-ups.')}
            onRetry={() => void followUps.refetch()}
          />
        ) : busy && rows.length === 0 ? (
          <TableSkeleton columns={3} rows={4} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={CalendarCheck2}
            title={
              filters.status === 'PENDING'
                ? filters.due === 'overdue'
                  ? 'Nothing overdue'
                  : 'No pending follow-ups'
                : `No ${CRM_LABELS.followUpStatus[filters.status].toLowerCase()} follow-ups`
            }
            description={
              filters.status === 'PENDING'
                ? 'Schedule follow-ups from a lead’s page so no enquiry goes cold.'
                : undefined
            }
            action={
              filtered ? (
                <Button
                  variant="outline"
                  onClick={() => {
                    onFiltersChange({ scope: filters.scope, status: 'PENDING' });
                  }}
                >
                  Show all pending
                </Button>
              ) : undefined
            }
          />
        ) : (
          <ul
            className={cn('divide-y', busy && 'opacity-60 transition-opacity')}
            aria-busy={busy || undefined}
            aria-label="Follow-ups"
          >
            {rows.map((f) => (
              <FollowUpItem
                key={f.id}
                followUp={f}
                showLead
                showAssignee={filters.scope === 'all'}
                canAct={access.inProject(f.lead.projectId, 'crm.lead.edit')}
                onAction={(mode) => {
                  setAction({ id: f.id, mode });
                }}
              />
            ))}
          </ul>
        )}
        {rows.length > 0 && !followUps.isError && !followUps.isPlaceholderData ? (
          <div className="border-t px-4 py-2.5">
            <DataTableLoadMore
              hasMore={Boolean(followUps.hasNextPage)}
              onLoadMore={() => {
                void followUps.fetchNextPage();
              }}
              isLoading={followUps.isFetchingNextPage}
              summary={`Showing ${formatNumber(rows.length)} ${rows.length === 1 ? 'follow-up' : 'follow-ups'}`}
              label="Load more follow-ups"
            />
          </div>
        ) : null}
      </div>

      <CompleteFollowUpDialog
        followUp={selected}
        mode={action?.mode ?? 'DONE'}
        onClose={() => {
          setAction(null);
        }}
      />
    </div>
  );
}
