import {
  FINANCE_LABELS,
  type InvoiceStatus,
  type JournalStatus,
  type PaymentStatus,
} from '@buildora/shared';
import { StatusBadge, type StatusTone } from '@/components/shared/status-badge';

const INVOICE_TONES: Record<InvoiceStatus, StatusTone> = {
  DRAFT: 'neutral',
  ISSUED: 'info',
  PARTIALLY_PAID: 'warning',
  PAID: 'success',
  CANCELLED: 'neutral',
};
const PAYMENT_TONES: Record<PaymentStatus, StatusTone> = {
  RECORDED: 'warning',
  CLEARED: 'success',
  BOUNCED: 'danger',
  REVERSED: 'neutral',
};
const JOURNAL_TONES: Record<JournalStatus, StatusTone> = {
  DRAFT: 'neutral',
  POSTED: 'success',
  REVERSED: 'neutral',
};

export function InvoiceStatusBadge({
  status,
  overdue,
}: {
  status: InvoiceStatus;
  overdue?: boolean;
}) {
  if (overdue) return <StatusBadge status="OVERDUE" label="Overdue" tone="danger" />;
  return (
    <StatusBadge
      status={status}
      label={FINANCE_LABELS.invoiceStatus[status]}
      tone={INVOICE_TONES[status]}
    />
  );
}

export function PaymentStatusBadge({ status }: { status: PaymentStatus }) {
  return (
    <StatusBadge
      status={status}
      label={FINANCE_LABELS.paymentStatus[status]}
      tone={PAYMENT_TONES[status]}
    />
  );
}

export function JournalStatusBadge({ status }: { status: JournalStatus }) {
  return (
    <StatusBadge
      status={status}
      label={FINANCE_LABELS.journalStatus[status]}
      tone={JOURNAL_TONES[status]}
    />
  );
}
