import { Archive } from 'lucide-react';
import { CRM_LABELS, CUSTOMER_LABELS, type KycStatus, type LeadStatus } from '@buildora/shared';
import { StatusBadge, type StatusTone } from '@/components/shared/status-badge';
import { cn } from '@/lib/utils';

/*
 * KYC and lead statuses are not in the shared STATUS_TONES map yet (VERIFIED and the
 * lead pipeline statuses would fall back to neutral), so their tones are given here.
 * TODO: move both maps into components/shared/status-badge.tsx.
 */
const KYC_TONES: Record<KycStatus, StatusTone> = {
  PENDING: 'warning',
  VERIFIED: 'success',
  REJECTED: 'danger',
};

const LEAD_TONES: Record<LeadStatus, StatusTone> = {
  NEW: 'info',
  CONTACTED: 'info',
  QUALIFIED: 'brand',
  SITE_VISIT_SCHEDULED: 'warning',
  SITE_VISIT_DONE: 'brand',
  NEGOTIATION: 'warning',
  WON: 'success',
  LOST: 'neutral',
};

/** KYC status; `null` = nothing recorded yet. */
export function KycStatusBadge({
  status,
  className,
}: {
  status: KycStatus | null;
  className?: string;
}) {
  if (status === null) {
    return <StatusBadge status="NONE" label="Not recorded" tone="neutral" className={className} />;
  }
  return (
    <StatusBadge
      status={status}
      label={CUSTOMER_LABELS.kycStatus[status]}
      tone={KYC_TONES[status]}
      className={className}
    />
  );
}

export function LeadStatusBadge({ status, className }: { status: LeadStatus; className?: string }) {
  return (
    <StatusBadge
      status={status}
      label={CRM_LABELS.leadStatus[status]}
      tone={LEAD_TONES[status]}
      className={className}
    />
  );
}

/** "Archived" marker for customer rows and headers (icon + text, never colour alone). */
export function ArchivedBadge({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-xs font-medium whitespace-nowrap text-muted-foreground',
        className,
      )}
    >
      <Archive aria-hidden className="size-3" />
      Archived
    </span>
  );
}
