import { HardHat, Package } from 'lucide-react';
import { VENDOR_LABELS, type BankAccountStatus } from '@buildora/shared';
import { StatusBadge, type StatusTone } from '@/components/shared/status-badge';
import { cn } from '@/lib/utils';

const BANK_TONES: Record<BankAccountStatus, StatusTone> = {
  PENDING: 'warning',
  ACTIVE: 'success',
  REJECTED: 'danger',
  CANCELLED: 'neutral',
  REPLACED: 'neutral',
};

export function BankStatusBadge({
  status,
  className,
}: {
  status: BankAccountStatus;
  className?: string;
}) {
  return (
    <StatusBadge
      status={status}
      label={VENDOR_LABELS.bankStatus[status]}
      tone={BANK_TONES[status]}
      className={className}
    />
  );
}

/** "Supplier" / "Contractor" chips (icon + text, never colour alone). */
export function VendorKindBadges({
  vendor,
  className,
}: {
  vendor: { isSupplier: boolean; isContractor: boolean };
  className?: string;
}) {
  const chip =
    'inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-xs font-medium whitespace-nowrap';
  return (
    <span className={cn('inline-flex flex-wrap gap-1', className)}>
      {vendor.isSupplier ? (
        <span className={chip}>
          <Package aria-hidden className="size-3" />
          {VENDOR_LABELS.kind.SUPPLIER}
        </span>
      ) : null}
      {vendor.isContractor ? (
        <span className={chip}>
          <HardHat aria-hidden className="size-3" />
          {VENDOR_LABELS.kind.CONTRACTOR}
        </span>
      ) : null}
    </span>
  );
}
