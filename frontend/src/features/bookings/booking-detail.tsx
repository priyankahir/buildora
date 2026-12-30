'use client';

import { ArrowLeft, ArrowRightLeft, Clock, Handshake, SearchX, ShieldAlert } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import {
  BOOKING_LABELS,
  SOLD_BOOKING_STATUSES,
  type BookingDto,
  type BookingStatus,
} from '@buildora/shared';
import { workspaceHref } from '@/components/layout/navigation';
import { DetailList } from '@/components/shared/details-drawer';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState, ErrorState } from '@/components/shared/states';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { DetailCard } from '@/features/customers/detail-card';
import { BookingAccountCard } from '@/features/finance/booking-account-card';
import { useNow } from '@/features/crm/time';
import { PdfButton } from '@/features/documents/pdf-button';
import { useCanInProject } from '@/features/projects/permissions';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { ApiError } from '@/lib/api-client';
import { formatDate, formatMoney } from '@/lib/format';
import { useBooking } from './api';
import { BookingStatusBadge, ScheduleStatusBadge } from './badges';
import {
  AgreementDialog,
  CancelDialog,
  DecisionDialog,
  RegistrationDialog,
  ReleaseDialog,
  TransferDialog,
  type BookingDialogKind,
} from './booking-dialogs';
import { holdTimeLeft } from './bookings-list';
import { ConfirmBookingDialog } from './confirm-booking-dialog';
import { bookingErrorText, errorText } from './errors';

const none = <span className="font-normal text-muted-foreground">—</span>;
/** A calendar date (YYYY-MM-DD) as written, whatever the viewer's zone. */
const day = (d: string | null) => formatDate(d ? `${d}T00:00:00Z` : null, { timeZone: 'UTC' });

function BackLink({ slug }: { slug: string }) {
  return (
    <Link
      href={workspaceHref(slug, '/bookings')}
      className="inline-flex items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft aria-hidden className="size-4" /> Bookings
    </Link>
  );
}

type OpenDialog = BookingDialogKind | 'confirm' | null;

/** Allotment letters exist for sold bookings only. */
export const hasAllotmentLetter = (status: BookingStatus) =>
  (SOLD_BOOKING_STATUSES as readonly BookingStatus[]).includes(status);

/** Booking forms exist for real bookings, not for released, rejected or expired holds. */
export const hasBookingForm = (b: Pick<BookingDto, 'status' | 'confirmedAt'>) =>
  b.status !== 'EXPIRED' && !(b.status === 'CANCELLED' && !b.confirmedAt);

/** PDF downloads for the booking (cosmetic gate; the API checks booking.view and state). */
function DocumentButtons({ b }: { b: BookingDto }) {
  const canView = useCanInProject(b.project.id, 'booking.view');
  if (!canView) return null;
  return (
    <>
      {hasAllotmentLetter(b.status) ? (
        <PdfButton
          path={`/organization/bookings/${b.id}/allotment-letter.pdf`}
          label="Allotment letter"
          ariaLabel="Download allotment letter"
          fallbackName={`allotment-letter-${b.bookingNumber}.pdf`}
          errorText={bookingErrorText}
        />
      ) : null}
      {hasBookingForm(b) ? (
        <PdfButton
          path={`/organization/bookings/${b.id}/booking-form.pdf`}
          label="Booking form"
          ariaLabel="Download booking form"
          fallbackName={`booking-form-${b.bookingNumber}.pdf`}
          errorText={bookingErrorText}
        />
      ) : null}
    </>
  );
}

/** Buttons for what the member may do now (cosmetic; the API checks every action). */
function useActions(b: BookingDto) {
  const p = b.project.id;
  const canHold = useCanInProject(p, 'booking.hold');
  const canConfirm = useCanInProject(p, 'booking.confirm');
  const canApprove = useCanInProject(p, 'booking.approve');
  const canCancel = useCanInProject(p, 'booking.cancel');
  const canCancelRegistered = useCanInProject(p, 'booking.cancel_registered');
  const canTransfer = useCanInProject(p, 'booking.transfer');
  const list: {
    kind: Exclude<OpenDialog, null>;
    label: string;
    variant: 'default' | 'outline' | 'ghost';
  }[] = [];
  switch (b.status) {
    case 'ON_HOLD':
      if (canConfirm) list.push({ kind: 'confirm', label: 'Confirm booking', variant: 'default' });
      if (canHold) list.push({ kind: 'release', label: 'Release hold', variant: 'outline' });
      break;
    case 'PENDING_APPROVAL':
      if (canApprove) {
        list.push({ kind: 'approve', label: 'Approve', variant: 'default' });
        list.push({ kind: 'reject', label: 'Reject', variant: 'outline' });
      }
      break;
    case 'CONFIRMED':
    case 'AGREEMENT_SIGNED':
      if (canConfirm) {
        list.push(
          b.status === 'CONFIRMED'
            ? { kind: 'agreement', label: 'Record agreement', variant: 'default' }
            : { kind: 'registration', label: 'Record registration', variant: 'default' },
        );
      }
      if (canTransfer) list.push({ kind: 'transfer', label: 'Transfer', variant: 'outline' });
      if (canCancel) list.push({ kind: 'cancel', label: 'Cancel booking', variant: 'ghost' });
      break;
    case 'REGISTERED':
      if (canCancel && canCancelRegistered) {
        list.push({ kind: 'cancel', label: 'Cancel booking', variant: 'ghost' });
      }
      break;
    default:
      break;
  }
  return list;
}

function Banners({ b }: { b: BookingDto }) {
  const { context } = useWorkspace();
  const slug = context.organization.slug;
  const now = useNow();
  const tz = context.settings.timeZone;
  const items: ReactNode[] = [];
  if (b.status === 'ON_HOLD' && b.holdExpiresAt) {
    items.push(
      <div
        key="hold"
        role="note"
        className="flex items-start gap-2 rounded-md bg-warning-soft px-3 py-2.5 text-[13px] text-warning-text"
      >
        <Clock aria-hidden className="mt-0.5 size-4 shrink-0" />
        <p>
          On hold until {formatDate(b.holdExpiresAt, { timeZone: tz, withTime: true })} (
          {holdTimeLeft(b.holdExpiresAt, now)}). Confirm before then, or the unit becomes available
          again.
        </p>
      </div>,
    );
  }
  if (b.status === 'PENDING_APPROVAL') {
    const reason = [...b.events].reverse().find((e) => e.toStatus === 'PENDING_APPROVAL')?.note;
    items.push(
      <div
        key="approval"
        role="note"
        className="rounded-md bg-warning-soft px-3 py-2.5 text-[13px] text-warning-text"
      >
        Waiting for approval{reason ? `: ${reason}` : '.'} The unit stays on hold meanwhile.
      </div>,
    );
  }
  if (b.transferredTo) {
    items.push(
      <div
        key="to"
        role="note"
        className="flex items-start gap-2 rounded-md bg-neutral-soft px-3 py-2.5 text-[13px] text-neutral-text"
      >
        <ArrowRightLeft aria-hidden className="mt-0.5 size-4 shrink-0" />
        <p>
          Transferred to a new owner. Continued as{' '}
          <Link
            className="font-medium underline"
            href={workspaceHref(slug, `/bookings/${b.transferredTo.id}`)}
          >
            {b.transferredTo.bookingNumber}
          </Link>
          .
        </p>
      </div>,
    );
  }
  if (b.transferredFrom) {
    items.push(
      <div
        key="from"
        role="note"
        className="flex items-start gap-2 rounded-md bg-info-soft px-3 py-2.5 text-[13px] text-info-text"
      >
        <ArrowRightLeft aria-hidden className="mt-0.5 size-4 shrink-0" />
        <p>
          Taken over from{' '}
          <Link
            className="font-medium underline"
            href={workspaceHref(slug, `/bookings/${b.transferredFrom.id}`)}
          >
            {b.transferredFrom.bookingNumber}
          </Link>
          .
        </p>
      </div>,
    );
  }
  if (b.cancellation) {
    const c = b.cancellation;
    items.push(
      <div
        key="cancel"
        role="note"
        className="rounded-md bg-danger-soft px-3 py-2.5 text-[13px] text-danger-text"
      >
        <p className="font-medium">
          Cancelled on {formatDate(c.createdAt, { timeZone: tz })} by {c.cancelledBy.name}
        </p>
        <p>Reason: {c.reason}</p>
        <p>
          Paid {formatMoney(c.amountPaid)} · charges kept {formatMoney(c.deductionAmount)} · refund{' '}
          {formatMoney(c.refundAmount)}
        </p>
      </div>,
    );
  }
  return items.length > 0 ? <div className="space-y-2">{items}</div> : null;
}

function OverviewCard({ b }: { b: BookingDto }) {
  const { context } = useWorkspace();
  const slug = context.organization.slug;
  const tz = context.settings.timeZone;
  return (
    <DetailCard title="Overview">
      <DetailList
        items={[
          {
            label: 'Customer',
            value: (
              <Link
                className="hover:underline"
                href={workspaceHref(slug, `/customers/${b.customer.id}`)}
              >
                {b.customer.fullName}{' '}
                <span className="font-mono text-xs text-muted-foreground">
                  {b.customer.customerCode}
                </span>
              </Link>
            ),
          },
          {
            label: 'Co-applicants',
            value:
              b.coApplicants.length > 0 ? (
                <ul>
                  {b.coApplicants.map((a) => (
                    <li key={a.id}>
                      <Link
                        className="hover:underline"
                        href={workspaceHref(slug, `/customers/${a.id}`)}
                      >
                        {a.fullName}
                      </Link>
                      {a.relation ? (
                        <span className="text-muted-foreground"> · {a.relation}</span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : (
                none
              ),
          },
          {
            label: 'Unit',
            value: (
              <Link
                className="hover:underline"
                href={workspaceHref(slug, `/projects/${b.project.id}`)}
              >
                {b.unit.buildingName} {b.unit.unitNumber}
                {b.unit.configuration ? ` · ${b.unit.configuration}` : ''} · {b.project.name}
              </Link>
            ),
          },
          {
            label: 'Lead',
            value: b.lead ? (
              <Link
                className="hover:underline"
                href={workspaceHref(slug, `/crm/leads/${b.lead.id}`)}
              >
                {b.lead.fullName}
              </Link>
            ) : (
              none
            ),
          },
          { label: 'Sales person', value: b.salesMember?.name ?? none },
          {
            label: 'Held by',
            value: `${b.heldBy.name} on ${formatDate(b.createdAt, { timeZone: tz })}`,
          },
          { label: 'Channel partner', value: b.channelPartnerName ?? none },
          { label: 'Payment plan', value: b.paymentPlan?.name ?? none },
          {
            label: 'Booking amount',
            value: b.bookingAmount
              ? `${formatMoney(b.bookingAmount)}${b.bookingAmountReference ? ` · ${b.bookingAmountReference}` : ''}`
              : none,
          },
          {
            label: 'Confirmed',
            value: b.confirmedAt ? formatDate(b.confirmedAt, { timeZone: tz }) : none,
          },
          ...(b.decidedBy
            ? [
                {
                  label: 'Decided by',
                  value: `${b.decidedBy.name} on ${formatDate(b.decidedAt, { timeZone: tz })}`,
                },
              ]
            : []),
          {
            label: 'Agreement',
            value: b.agreementDate
              ? `${day(b.agreementDate)}${b.agreementNumber ? ` · No. ${b.agreementNumber}` : ''}`
              : none,
          },
          {
            label: 'Registration',
            value: b.registrationDate
              ? `${day(b.registrationDate)}${b.registrationNumber ? ` · No. ${b.registrationNumber}` : ''}`
              : none,
          },
          ...(b.notes ? [{ label: 'Notes', value: b.notes }] : []),
        ]}
      />
    </DetailCard>
  );
}

function PriceCard({ b }: { b: BookingDto }) {
  if (b.priceComponents.length === 0) {
    return (
      <DetailCard title="Price">
        <p className="text-[13px] text-muted-foreground">
          The price is frozen from the unit when the booking is confirmed.
        </p>
      </DetailCard>
    );
  }
  return (
    <DetailCard
      title="Price"
      description="Frozen at confirmation; later price changes do not affect it."
    >
      <ul className="divide-y rounded-md border text-[13px]">
        {b.priceComponents.map((c) => (
          <li
            key={`${c.componentType}-${c.label}`}
            className="flex justify-between gap-3 px-3 py-1.5"
          >
            <span>
              {c.label}
              {Number(c.gstRate) > 0 ? (
                <span className="text-muted-foreground"> · GST {c.gstRate}%</span>
              ) : null}
            </span>
            <span className="tabular-nums">{formatMoney(c.amount)}</span>
          </li>
        ))}
        {Number(b.discountAmount) > 0 ? (
          <li className="flex justify-between gap-3 px-3 py-1.5">
            <span>
              Discount
              {b.discountReason ? (
                <span className="text-muted-foreground"> · {b.discountReason}</span>
              ) : null}
            </span>
            <span className="tabular-nums">− {formatMoney(b.discountAmount)}</span>
          </li>
        ) : null}
        <li className="flex justify-between gap-3 px-3 py-1.5">
          <span>GST</span>
          <span className="tabular-nums">{formatMoney(b.gstAmount)}</span>
        </li>
        <li className="flex justify-between gap-3 bg-muted/40 px-3 py-2 font-semibold">
          <span>Agreement value</span>
          <span className="tabular-nums">{formatMoney(b.agreementValue)}</span>
        </li>
      </ul>
    </DetailCard>
  );
}

function ScheduleCard({ b }: { b: BookingDto }) {
  if (b.schedule.length === 0) return null;
  return (
    <DetailCard
      title="Payment schedule"
      description={b.paymentPlan ? `From the plan “${b.paymentPlan.name}”.` : undefined}
    >
      <div className="-mx-4 overflow-x-auto sm:-mx-5">
        <table className="w-full text-[13px]">
          <caption className="sr-only">Instalments</caption>
          <thead className="text-left text-xs text-muted-foreground">
            <tr className="border-b">
              <th scope="col" className="px-4 py-2 font-medium sm:px-5">
                Instalment
              </th>
              <th scope="col" className="px-2 py-2 font-medium">
                Due
              </th>
              <th scope="col" className="px-2 py-2 text-right font-medium">
                Amount
              </th>
              <th scope="col" className="hidden px-2 py-2 text-right font-medium md:table-cell">
                GST
              </th>
              <th scope="col" className="px-2 py-2 text-right font-medium">
                Total
              </th>
              <th scope="col" className="px-4 py-2 font-medium sm:px-5">
                Status
              </th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {b.schedule.map((s) => (
              <tr key={s.id}>
                <td className="px-4 py-2 sm:px-5">
                  {s.label} <span className="text-muted-foreground">({s.percentage}%)</span>
                </td>
                <td className="px-2 py-2 whitespace-nowrap">
                  {s.dueDate ? day(s.dueDate) : BOOKING_LABELS.planTrigger[s.trigger]}
                </td>
                <td className="px-2 py-2 text-right tabular-nums">{formatMoney(s.amount)}</td>
                <td className="hidden px-2 py-2 text-right tabular-nums md:table-cell">
                  {formatMoney(s.gstAmount)}
                </td>
                <td className="px-2 py-2 text-right tabular-nums">{formatMoney(s.total)}</td>
                <td className="px-4 py-2 sm:px-5">
                  <ScheduleStatusBadge status={s.status} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </DetailCard>
  );
}

function HistoryCard({ b }: { b: BookingDto }) {
  const { context } = useWorkspace();
  return (
    <DetailCard title="History">
      <ol className="space-y-3">
        {[...b.events].reverse().map((e) => (
          <li key={e.id} className="flex gap-3 text-[13px]">
            <span aria-hidden className="mt-1.5 size-2 shrink-0 rounded-full bg-primary" />
            <div className="min-w-0">
              <p className="font-medium">
                {e.fromStatus
                  ? `${BOOKING_LABELS.bookingStatus[e.fromStatus]} → ${BOOKING_LABELS.bookingStatus[e.toStatus]}`
                  : BOOKING_LABELS.bookingStatus[e.toStatus]}
              </p>
              {e.note ? <p className="text-muted-foreground">{e.note}</p> : null}
              <p className="text-xs text-muted-foreground">
                {e.actor?.name ?? 'System'} ·{' '}
                {formatDate(e.createdAt, { timeZone: context.settings.timeZone, withTime: true })}
              </p>
            </div>
          </li>
        ))}
      </ol>
    </DetailCard>
  );
}

/** One booking: status, price, schedule, history and the actions allowed now. */
export function BookingDetail({ bookingId }: { bookingId: string }) {
  const { context } = useWorkspace();
  const router = useRouter();
  const slug = context.organization.slug;
  const booking = useBooking(context.organization.id, bookingId);
  const [open, setOpen] = useState<OpenDialog>(null);

  if (booking.isPending) {
    return (
      <div className="space-y-6" aria-busy="true">
        <Skeleton className="h-8 w-56" />
        <div className="grid gap-6 lg:grid-cols-2">
          <Skeleton className="h-64" />
          <Skeleton className="h-64" />
        </div>
      </div>
    );
  }

  if (booking.isError) {
    const status = booking.error instanceof ApiError ? booking.error.status : 0;
    if (status === 404 || status === 400 || status === 422) {
      return (
        <EmptyState
          icon={SearchX}
          title="Booking not found"
          description="It does not exist, or you cannot see bookings of its project."
          action={
            <Button asChild variant="outline">
              <Link href={workspaceHref(slug, '/bookings')}>Back to bookings</Link>
            </Button>
          }
        />
      );
    }
    if (status === 403) {
      return (
        <EmptyState
          icon={ShieldAlert}
          title="You cannot open this booking"
          description={errorText(booking.error, 'You do not have permission to view bookings.')}
        />
      );
    }
    return (
      <div className="space-y-6">
        <BackLink slug={slug} />
        <ErrorState
          message={errorText(booking.error, 'Could not load the booking.')}
          requestId={booking.error instanceof ApiError ? booking.error.requestId : undefined}
          onRetry={() => void booking.refetch()}
        />
      </div>
    );
  }

  return (
    <Loaded
      b={booking.data}
      open={open}
      setOpen={setOpen}
      onTransferred={(next) => {
        router.push(workspaceHref(slug, `/bookings/${next.id}`));
      }}
    />
  );
}

function Loaded({
  b,
  open,
  setOpen,
  onTransferred,
}: {
  b: BookingDto;
  open: OpenDialog;
  setOpen: (next: OpenDialog) => void;
  onTransferred: (next: BookingDto) => void;
}) {
  const { context } = useWorkspace();
  const actions = useActions(b);
  const close = () => {
    setOpen(null);
  };
  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <BackLink slug={context.organization.slug} />
        <PageHeader
          title={`Booking ${b.bookingNumber}`}
          description={`${b.unit.buildingName} ${b.unit.unitNumber} · ${b.customer.fullName}`}
          actions={
            <>
              <DocumentButtons b={b} />
              {actions.map((a) => (
                <Button
                  key={a.kind}
                  variant={a.variant}
                  className={a.kind === 'cancel' ? 'text-danger-text' : undefined}
                  onClick={() => {
                    setOpen(a.kind);
                  }}
                >
                  {a.label}
                </Button>
              ))}
            </>
          }
        />
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 font-mono text-xs">
            <Handshake aria-hidden className="size-3" />
            {b.bookingNumber}
          </span>
          <BookingStatusBadge status={b.status} />
          {b.agreementValue ? (
            <span className="text-[13px] font-semibold tabular-nums">
              {formatMoney(b.agreementValue)}
            </span>
          ) : null}
        </div>
      </div>

      <Banners b={b} />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-start">
        <div className="space-y-6">
          <OverviewCard b={b} />
          <ScheduleCard b={b} />
          <BookingAccountCard booking={b} />
        </div>
        <div className="space-y-6">
          <PriceCard b={b} />
          <HistoryCard b={b} />
        </div>
      </div>

      <ConfirmBookingDialog booking={b} open={open === 'confirm'} onClose={close} />
      <ReleaseDialog booking={b} open={open === 'release'} onClose={close} />
      <DecisionDialog booking={b} decision="APPROVED" open={open === 'approve'} onClose={close} />
      <DecisionDialog booking={b} decision="REJECTED" open={open === 'reject'} onClose={close} />
      <AgreementDialog booking={b} open={open === 'agreement'} onClose={close} />
      <RegistrationDialog booking={b} open={open === 'registration'} onClose={close} />
      <CancelDialog booking={b} open={open === 'cancel'} onClose={close} />
      <TransferDialog
        booking={b}
        open={open === 'transfer'}
        onClose={close}
        onDone={onTransferred}
      />
    </div>
  );
}
