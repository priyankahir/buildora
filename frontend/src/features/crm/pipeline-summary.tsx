'use client';

import { AlertTriangle, CalendarClock, CalendarDays, Trophy, UserX, XCircle } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import {
  CRM_LABELS,
  OPEN_LEAD_STATUSES,
  type LeadStatus,
  type LeadSummaryDto,
} from '@buildora/shared';
import type { StatusTone } from '@/components/shared/status-badge';
import { Skeleton } from '@/components/ui/skeleton';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';
import { LEAD_STATUS_TONES } from './badges';

/** Which summary card is "on" (its filter is applied to the leads list). */
export type SummaryCard =
  | { kind: 'status'; status: LeadStatus }
  | { kind: 'unassigned' }
  | { kind: 'overdue' }
  | { kind: 'today' }
  | { kind: 'visits' };

const toneBar: Record<StatusTone, string> = {
  success: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-danger',
  info: 'bg-info',
  neutral: 'bg-neutral-text/40',
  brand: 'bg-primary',
};

const toneText: Record<StatusTone, string> = {
  success: 'text-success-text',
  warning: 'text-warning-text',
  danger: 'text-danger-text',
  info: 'text-info-text',
  neutral: 'text-neutral-text',
  brand: 'text-primary',
};

function SummaryButton({
  label,
  count,
  noun,
  tone,
  icon: Icon,
  active,
  emphasise = false,
  onClick,
}: {
  label: string;
  count: number;
  noun: string;
  tone: StatusTone;
  icon?: LucideIcon;
  active: boolean;
  /** Fill the card with the tone (e.g. overdue follow-ups waiting). */
  emphasise?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      aria-label={`${label}: ${formatNumber(count)} ${noun}`}
      onClick={onClick}
      className={cn(
        'group relative flex min-w-0 flex-col gap-1 overflow-hidden rounded-lg border bg-card px-3 py-2.5 text-left transition-colors hover:border-primary/40 hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        active && 'border-primary bg-secondary ring-1 ring-primary',
        emphasise && !active && 'border-transparent',
        emphasise && !active && tone === 'danger' && 'bg-danger-soft',
        emphasise && !active && tone === 'warning' && 'bg-warning-soft',
      )}
    >
      <span aria-hidden className={cn('absolute inset-x-0 top-0 h-0.5', toneBar[tone])} />
      <span className="flex items-center justify-between gap-2">
        <span
          className={cn(
            'truncate text-xs font-medium',
            emphasise ? toneText[tone] : 'text-muted-foreground',
          )}
        >
          {label}
        </span>
        {Icon ? <Icon aria-hidden className={cn('size-3.5 shrink-0', toneText[tone])} /> : null}
      </span>
      <span
        className={cn(
          'tabular text-xl font-semibold tracking-tight',
          emphasise ? toneText[tone] : 'text-foreground',
        )}
      >
        {formatNumber(count)}
      </span>
    </button>
  );
}

function SummarySkeleton() {
  return (
    <div className="space-y-3" aria-busy="true" aria-label="Loading pipeline">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {OPEN_LEAD_STATUSES.map((s) => (
          <Skeleton key={s} className="h-[68px] rounded-lg" />
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <Skeleton key={i} className="h-[68px] rounded-lg" />
        ))}
      </div>
    </div>
  );
}

/**
 * Pipeline numbers (only leads the member can see). Every card is a button that filters
 * the leads list below; pressing an active card again clears its filter.
 */
export function PipelineSummary({
  summary,
  isLoading,
  error,
  active,
  onSelect,
}: {
  summary: LeadSummaryDto | undefined;
  isLoading: boolean;
  error: { message: string; onRetry: () => void } | null;
  active: SummaryCard | null;
  onSelect: (card: SummaryCard) => void;
}) {
  if (error) {
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-4 py-3 text-[13px]"
      >
        <span className="flex items-center gap-2 text-danger-text">
          <AlertTriangle aria-hidden className="size-4" />
          Pipeline numbers could not be loaded. {error.message}
        </span>
        <button
          type="button"
          onClick={error.onRetry}
          className="font-medium text-primary underline-offset-4 hover:underline"
        >
          Try again
        </button>
      </div>
    );
  }
  if (isLoading || !summary) return <SummarySkeleton />;

  const openTotal = OPEN_LEAD_STATUSES.reduce((n, s) => n + (summary.byStatus[s] ?? 0), 0);
  const isActive = (card: SummaryCard) =>
    active !== null &&
    active.kind === card.kind &&
    (card.kind !== 'status' || (active.kind === 'status' && active.status === card.status));

  return (
    <section aria-labelledby="crm-pipeline-heading" className="space-y-2">
      <div className="flex items-baseline justify-between gap-2">
        <h2 id="crm-pipeline-heading" className="text-sm font-medium">
          Pipeline
        </h2>
        <p className="text-xs text-muted-foreground">
          {formatNumber(openTotal)} open {openTotal === 1 ? 'lead' : 'leads'}
        </p>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {OPEN_LEAD_STATUSES.map((status) => {
          const card: SummaryCard = { kind: 'status', status };
          return (
            <SummaryButton
              key={status}
              label={CRM_LABELS.leadStatus[status]}
              count={summary.byStatus[status] ?? 0}
              noun="leads"
              tone={LEAD_STATUS_TONES[status]}
              active={isActive(card)}
              onClick={() => {
                onSelect(card);
              }}
            />
          );
        })}
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        <SummaryButton
          label="Overdue follow-ups"
          count={summary.overdueFollowUps}
          noun="overdue"
          tone="danger"
          icon={AlertTriangle}
          emphasise={summary.overdueFollowUps > 0}
          active={isActive({ kind: 'overdue' })}
          onClick={() => {
            onSelect({ kind: 'overdue' });
          }}
        />
        <SummaryButton
          label="Follow-ups today"
          count={summary.todayFollowUps}
          noun="due today"
          tone="warning"
          icon={CalendarClock}
          emphasise={summary.todayFollowUps > 0}
          active={isActive({ kind: 'today' })}
          onClick={() => {
            onSelect({ kind: 'today' });
          }}
        />
        <SummaryButton
          label="Upcoming site visits"
          count={summary.upcomingSiteVisits}
          noun="visits"
          tone="info"
          icon={CalendarDays}
          active={isActive({ kind: 'visits' })}
          onClick={() => {
            onSelect({ kind: 'visits' });
          }}
        />
        <SummaryButton
          label="Unassigned"
          count={summary.unassigned}
          noun="open leads"
          tone="neutral"
          icon={UserX}
          active={isActive({ kind: 'unassigned' })}
          onClick={() => {
            onSelect({ kind: 'unassigned' });
          }}
        />
        <SummaryButton
          label={CRM_LABELS.leadStatus.WON}
          count={summary.byStatus.WON ?? 0}
          noun="leads"
          tone="success"
          icon={Trophy}
          active={isActive({ kind: 'status', status: 'WON' })}
          onClick={() => {
            onSelect({ kind: 'status', status: 'WON' });
          }}
        />
        <SummaryButton
          label={CRM_LABELS.leadStatus.LOST}
          count={summary.byStatus.LOST ?? 0}
          noun="leads"
          tone="danger"
          icon={XCircle}
          active={isActive({ kind: 'status', status: 'LOST' })}
          onClick={() => {
            onSelect({ kind: 'status', status: 'LOST' });
          }}
        />
      </div>
    </section>
  );
}
