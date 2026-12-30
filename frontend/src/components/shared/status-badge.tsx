import { cn } from '@/lib/utils';
import { humanize } from '@/lib/format';

export type StatusTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral' | 'brand';

/**
 * The ONE place that maps business statuses to colours (docs/DESIGN_SYSTEM.md §2).
 * Every module uses <StatusBadge status="…" />, so "ON_HOLD" looks the same in
 * inventory, bookings and reports.
 */
export const STATUS_TONES: Record<string, StatusTone> = {
  // Units
  AVAILABLE: 'success',
  ON_HOLD: 'warning',
  BOOKED: 'info',
  SOLD: 'brand',
  BLOCKED: 'neutral',
  NOT_FOR_SALE: 'neutral',
  // Bookings
  PENDING_APPROVAL: 'warning',
  CONFIRMED: 'info',
  AGREEMENT_SIGNED: 'brand',
  REGISTERED: 'brand',
  TRANSFERRED: 'neutral',
  EXPIRED: 'neutral',
  CANCELLED: 'danger',
  // Money
  PAID: 'success',
  PARTIALLY_PAID: 'warning',
  PENDING: 'warning',
  DEMANDED: 'info',
  OVERDUE: 'danger',
  CLEARED: 'success',
  BOUNCED: 'danger',
  REVERSED: 'neutral',
  // Workflow
  DRAFT: 'neutral',
  SUBMITTED: 'info',
  APPROVED: 'success',
  REJECTED: 'danger',
  POSTED: 'success',
  // Purchasing
  ORDERED: 'info',
  PARTIALLY_RECEIVED: 'warning',
  RECEIVED: 'success',
  // Membership / organization
  ACTIVE: 'success',
  INVITED: 'info',
  SUSPENDED: 'warning',
  REMOVED: 'neutral',
  CLOSED: 'neutral',
};

const toneClasses: Record<StatusTone, { badge: string; dot: string }> = {
  success: { badge: 'bg-success-soft text-success-text', dot: 'bg-success' },
  warning: { badge: 'bg-warning-soft text-warning-text', dot: 'bg-warning' },
  danger: { badge: 'bg-danger-soft text-danger-text', dot: 'bg-danger' },
  info: { badge: 'bg-info-soft text-info-text', dot: 'bg-info' },
  neutral: { badge: 'bg-neutral-soft text-neutral-text', dot: 'bg-neutral-text/60' },
  brand: { badge: 'bg-secondary text-primary', dot: 'bg-primary' },
};

export function statusTone(status: string): StatusTone {
  return STATUS_TONES[status] ?? 'neutral';
}

interface StatusBadgeProps {
  status: string;
  /** Override the default human label ("ON_HOLD" → "On hold"). */
  label?: string;
  tone?: StatusTone;
  className?: string;
}

/** Colour + dot + text label: status is never conveyed by colour alone (WCAG 1.4.1). */
export function StatusBadge({ status, label, tone, className }: StatusBadgeProps) {
  const classes = toneClasses[tone ?? statusTone(status)];
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-medium whitespace-nowrap',
        classes.badge,
        className,
      )}
      data-status={status}
    >
      <span aria-hidden className={cn('size-1.5 rounded-full', classes.dot)} />
      {label ?? humanize(status)}
    </span>
  );
}
