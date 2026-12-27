import { BOOKING_LABELS, type BookingStatus, type ScheduleItemStatus } from '@buildora/shared';
import { StatusBadge, type StatusTone } from '@/components/shared/status-badge';

/* Booking statuses use the shared STATUS_TONES map; schedule rows get their own tones. */
const SCHEDULE_TONES: Record<ScheduleItemStatus, StatusTone> = {
  PENDING: 'neutral',
  DEMANDED: 'info',
  PARTIALLY_PAID: 'warning',
  PAID: 'success',
  WAIVED: 'neutral',
  CANCELLED: 'neutral',
};

export function BookingStatusBadge({
  status,
  className,
}: {
  status: BookingStatus;
  className?: string;
}) {
  return (
    <StatusBadge
      status={status}
      label={BOOKING_LABELS.bookingStatus[status]}
      className={className}
    />
  );
}

export function ScheduleStatusBadge({ status }: { status: ScheduleItemStatus }) {
  return (
    <StatusBadge
      status={status}
      label={BOOKING_LABELS.scheduleStatus[status]}
      tone={SCHEDULE_TONES[status]}
    />
  );
}
