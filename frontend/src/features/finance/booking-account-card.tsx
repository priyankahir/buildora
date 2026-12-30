'use client';

import Link from 'next/link';
import { useState } from 'react';
import {
  FINANCE_LABELS,
  moneyToPaise,
  SOLD_BOOKING_STATUSES,
  type BookingDto,
  type BookingStatus,
  type InvoiceSummaryDto,
} from '@buildora/shared';
import { workspaceHref } from '@/components/layout/navigation';
import { ErrorState } from '@/components/shared/states';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { DetailCard } from '@/features/customers/detail-card';
import { useCanInProject } from '@/features/projects/permissions';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { cn } from '@/lib/utils';
import { formatDate, formatMoney } from '@/lib/format';
import { useBookingStatement } from './api';
import { InvoiceStatusBadge, PaymentStatusBadge } from './badges';
import { errorText } from './errors';
import { RaiseDemandDialog } from './raise-demand-dialog';
import { DownloadReceiptButton } from './receipt-actions';
import { RecordPaymentDialog } from './record-payment-dialog';

/** A calendar date (YYYY-MM-DD) as written, whatever the viewer's zone. */
const day = (d: string | null) => formatDate(d ? `${d}T00:00:00Z` : null, { timeZone: 'UTC' });

const sold = (status: BookingStatus) =>
  (SOLD_BOOKING_STATUSES as readonly BookingStatus[]).includes(status);

/** Bookings that ever had money attached (sold now, or closed after being sold). */
const hasAccount = (b: BookingDto) =>
  sold(b.status) || ((b.status === 'CANCELLED' || b.status === 'TRANSFERRED') && b.confirmedAt);

function Figure({ label, value, tone }: { label: string; value: string; tone?: 'danger' }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          'text-[15px] font-semibold tabular-nums',
          tone === 'danger' ? 'text-danger-text' : undefined,
        )}
      >
        {value}
      </dd>
    </div>
  );
}

/**
 * The booking's money position: demands raised, payments received and what is still to
 * collect, with "Raise demand" and "Record payment" for members who may do so.
 */
export function BookingAccountCard({ booking }: { booking: BookingDto }) {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const slug = context.organization.slug;
  const p = booking.project.id;
  const canViewInvoices = useCanInProject(p, 'finance.invoice.view');
  const canViewPayments = useCanInProject(p, 'finance.payment.view');
  const canCreate = useCanInProject(p, 'finance.invoice.create');
  const canIssue = useCanInProject(p, 'finance.invoice.issue');
  const canRecord = useCanInProject(p, 'finance.payment.record');
  const visible = (canViewInvoices || canViewPayments) && Boolean(hasAccount(booking));
  const statement = useBookingStatement(orgId, booking.id, visible);
  const [demandOpen, setDemandOpen] = useState(false);
  const [paymentKey, setPaymentKey] = useState(0);
  const [paymentOpen, setPaymentOpen] = useState(false);

  if (!visible) return null;
  const active = sold(booking.status);
  const openDemands: InvoiceSummaryDto[] = (statement.data?.invoices ?? [])
    .filter((i) => i.status === 'ISSUED' || i.status === 'PARTIALLY_PAID')
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));

  return (
    <DetailCard
      title="Account"
      description="Demands raised, payments received and what is left to collect."
      actions={
        active ? (
          <>
            {canCreate ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setDemandOpen(true);
                }}
              >
                Raise demand
              </Button>
            ) : null}
            {canRecord ? (
              <Button
                size="sm"
                onClick={() => {
                  setPaymentKey((k) => k + 1);
                  setPaymentOpen(true);
                }}
              >
                Record payment
              </Button>
            ) : null}
          </>
        ) : null
      }
    >
      {statement.isPending ? (
        <div className="space-y-3" aria-busy="true">
          <Skeleton className="h-12" />
          <Skeleton className="h-24" />
        </div>
      ) : statement.isError ? (
        <ErrorState
          message={errorText(statement.error, 'Could not load the account.')}
          onRetry={() => void statement.refetch()}
        />
      ) : (
        <div className="space-y-5">
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">
            <Figure label="Agreement value" value={formatMoney(statement.data.agreementValue)} />
            <Figure label="Demanded" value={formatMoney(statement.data.demanded)} />
            <Figure label="Received" value={formatMoney(statement.data.received)} />
            <Figure label="Outstanding" value={formatMoney(statement.data.outstanding)} />
            <Figure
              label="Overdue"
              value={formatMoney(statement.data.overdue)}
              tone={moneyToPaise(statement.data.overdue) > 0 ? 'danger' : undefined}
            />
            <Figure
              label="Balance to collect"
              value={formatMoney(statement.data.balanceToCollect)}
            />
          </dl>
          {moneyToPaise(statement.data.unallocated) > 0 ? (
            <p className="text-[13px] text-muted-foreground">
              {formatMoney(statement.data.unallocated)} received is not yet applied to a demand
              (advance).
            </p>
          ) : null}

          {canViewInvoices ? (
            <section aria-label="Demands" className="space-y-2">
              <h3 className="text-[13px] font-medium">Demands</h3>
              {statement.data.invoices.length === 0 ? (
                <p className="text-[13px] text-muted-foreground">No demands raised yet.</p>
              ) : (
                <ul className="divide-y rounded-md border text-[13px]">
                  {statement.data.invoices.map((i) => (
                    <li
                      key={i.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                    >
                      <span className="min-w-0">
                        <Link
                          href={workspaceHref(slug, `/finance/invoices/${i.id}`)}
                          className="font-mono text-xs font-medium hover:text-primary hover:underline"
                        >
                          {i.invoiceNumber ?? 'Draft demand'}
                        </Link>
                        <span className="block text-xs text-muted-foreground">
                          Due {day(i.dueDate)}
                        </span>
                      </span>
                      <span className="flex items-center gap-2">
                        <span className="text-right tabular-nums">
                          {formatMoney(i.total)}
                          {moneyToPaise(i.outstanding) > 0 && i.status !== 'DRAFT' ? (
                            <span className="block text-xs text-muted-foreground">
                              {formatMoney(i.outstanding)} due
                            </span>
                          ) : null}
                        </span>
                        <InvoiceStatusBadge status={i.status} overdue={i.overdue} />
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ) : null}

          {canViewPayments ? (
            <section aria-label="Payments" className="space-y-2">
              <h3 className="text-[13px] font-medium">Payments</h3>
              {statement.data.payments.length === 0 ? (
                <p className="text-[13px] text-muted-foreground">No payments recorded yet.</p>
              ) : (
                <ul className="divide-y rounded-md border text-[13px]">
                  {statement.data.payments.map((pay) => (
                    <li
                      key={pay.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                    >
                      <span className="min-w-0">
                        <Link
                          href={workspaceHref(slug, `/finance/payments/${pay.id}`)}
                          className="font-mono text-xs font-medium hover:text-primary hover:underline"
                        >
                          {pay.paymentNumber}
                        </Link>
                        <span className="block text-xs text-muted-foreground">
                          {FINANCE_LABELS.paymentMode[pay.mode]} · {day(pay.paymentDate)}
                          {pay.receiptNumber ? ` · ${pay.receiptNumber}` : ''}
                        </span>
                      </span>
                      <span className="flex items-center gap-2">
                        <span className="tabular-nums">{formatMoney(pay.amount)}</span>
                        <PaymentStatusBadge status={pay.status} />
                        {pay.receiptNumber ? (
                          <DownloadReceiptButton
                            paymentId={pay.id}
                            receiptNumber={pay.receiptNumber}
                            iconOnly
                          />
                        ) : null}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ) : null}
        </div>
      )}

      {canCreate ? (
        <RaiseDemandDialog
          bookingId={booking.id}
          instalments={booking.schedule}
          canIssue={canIssue}
          open={demandOpen}
          onClose={() => {
            setDemandOpen(false);
          }}
        />
      ) : null}
      {canRecord ? (
        <RecordPaymentDialog
          key={paymentKey}
          bookingId={booking.id}
          openDemands={openDemands}
          open={paymentOpen}
          onClose={() => {
            setPaymentOpen(false);
          }}
        />
      ) : null}
    </DetailCard>
  );
}
