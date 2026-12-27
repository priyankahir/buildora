'use client';

import { Handshake } from 'lucide-react';
import Link from 'next/link';
import { workspaceHref } from '@/components/layout/navigation';
import { EmptyState } from '@/components/shared/states';
import { Skeleton } from '@/components/ui/skeleton';
import { DetailCard } from '@/features/customers/detail-card';
import { useCanSomewhere } from '@/features/projects/permissions';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { formatMoney } from '@/lib/format';
import { useBookingsOf } from './api';
import { BookingStatusBadge } from './badges';
import { errorText } from './errors';

/** The customer's bookings (primary applicant), for members who may view bookings. */
export function CustomerBookingsCard({
  customerId,
  className,
}: {
  customerId: string;
  className?: string;
}) {
  const { context } = useWorkspace();
  const canView = useCanSomewhere('booking.view');
  const bookings = useBookingsOf(context.organization.id, { customerId }, canView);
  if (!canView) return null;
  const rows = bookings.data?.data ?? [];
  return (
    <DetailCard
      title="Bookings"
      description="Units held or bought by this customer"
      className={className}
    >
      {bookings.isPending ? (
        <Skeleton className="h-16" />
      ) : bookings.isError ? (
        <p role="alert" className="text-[13px] text-danger-text">
          {errorText(bookings.error, 'Could not load bookings.')}
        </p>
      ) : rows.length === 0 ? (
        <EmptyState
          icon={Handshake}
          title="No bookings"
          description="Put a unit on hold for this customer from a project’s inventory."
          className="py-6"
        />
      ) : (
        <ul className="divide-y text-[13px]">
          {rows.map((b) => (
            <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="min-w-0">
                <Link
                  href={workspaceHref(context.organization.slug, `/bookings/${b.id}`)}
                  className="font-mono text-xs font-medium hover:underline"
                >
                  {b.bookingNumber}
                </Link>
                <span className="block">
                  {b.unit.buildingName} {b.unit.unitNumber} · {b.project.name}
                </span>
              </span>
              <span className="flex items-center gap-2">
                <span className="tabular-nums">{formatMoney(b.agreementValue)}</span>
                <BookingStatusBadge status={b.status} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </DetailCard>
  );
}
