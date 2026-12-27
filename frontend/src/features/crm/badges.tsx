import {
  CRM_LABELS,
  type FollowUpStatus,
  type LeadStatus,
  type SiteVisitStatus,
} from '@buildora/shared';
import { StatusBadge, type StatusTone } from '@/components/shared/status-badge';
import type { DueState } from './time';

/**
 * Colours of CRM statuses. Early pipeline stages are calm (info/neutral), stages close
 * to a sale draw attention (warning), outcomes are success/danger. Text always uses the
 * AA-contrast `*-text` colours through <StatusBadge>, and the label is always shown.
 */
export const LEAD_STATUS_TONES: Record<LeadStatus, StatusTone> = {
  NEW: 'info',
  CONTACTED: 'neutral',
  QUALIFIED: 'brand',
  SITE_VISIT_SCHEDULED: 'warning',
  SITE_VISIT_DONE: 'brand',
  NEGOTIATION: 'warning',
  WON: 'success',
  LOST: 'danger',
};

const FOLLOW_UP_TONES: Record<FollowUpStatus, StatusTone> = {
  PENDING: 'warning',
  DONE: 'success',
  CANCELLED: 'neutral',
};

const SITE_VISIT_TONES: Record<SiteVisitStatus, StatusTone> = {
  SCHEDULED: 'info',
  COMPLETED: 'success',
  CANCELLED: 'neutral',
  NO_SHOW: 'danger',
};

const DUE_LABELS: Record<DueState, { label: string; tone: StatusTone }> = {
  overdue: { label: 'Overdue', tone: 'danger' },
  today: { label: 'Due today', tone: 'warning' },
  upcoming: { label: 'Upcoming', tone: 'info' },
};

export function LeadStatusBadge({ status, className }: { status: LeadStatus; className?: string }) {
  return (
    <StatusBadge
      status={status}
      tone={LEAD_STATUS_TONES[status]}
      label={CRM_LABELS.leadStatus[status]}
      className={className}
    />
  );
}

export function FollowUpStatusBadge({ status }: { status: FollowUpStatus }) {
  return (
    <StatusBadge
      status={status}
      tone={FOLLOW_UP_TONES[status]}
      label={CRM_LABELS.followUpStatus[status]}
    />
  );
}

export function SiteVisitStatusBadge({ status }: { status: SiteVisitStatus }) {
  return (
    <StatusBadge
      status={status}
      tone={SITE_VISIT_TONES[status]}
      label={CRM_LABELS.siteVisitStatus[status]}
    />
  );
}

/** "Overdue" / "Due today" / "Upcoming" for something still pending. */
export function DueBadge({ state }: { state: DueState }) {
  const { label, tone } = DUE_LABELS[state];
  return <StatusBadge status={state.toUpperCase()} tone={tone} label={label} />;
}
