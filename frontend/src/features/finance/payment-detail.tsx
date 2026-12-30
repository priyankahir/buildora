'use client';

import { Mail, ReceiptText } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { FINANCE_LABELS, type PaymentDto } from '@buildora/shared';
import { workspaceHref } from '@/components/layout/navigation';
import { DetailList } from '@/components/shared/details-drawer';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { DetailCard } from '@/features/customers/detail-card';
import { AttachmentList } from '@/features/documents/attachment-list';
import { useCanInProject } from '@/features/projects/permissions';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { formatDate, formatMoney } from '@/lib/format';
import { usePayment } from './api';
import { PaymentStatusBadge } from './badges';
import { BouncePaymentDialog, ClearPaymentDialog, ReversePaymentDialog } from './finance-dialogs';
import { DownloadReceiptButton, EmailReceiptDialog } from './receipt-actions';
import { BackLink, RecordState } from './record-state';

const day = (d: string | null) => formatDate(d ? `${d}T00:00:00Z` : null, { timeZone: 'UTC' });
const BACK = { path: '/finance/payments', label: 'Payments' };
type Kind = 'clear' | 'bounce' | 'reverse';

/** Which actions fit the payment's state and the member's rights (cosmetic only). */
export function paymentActions(
  p: Pick<PaymentDto, 'status'>,
  rights: { record: boolean; reverse: boolean },
): { kind: Kind; label: string; variant: 'default' | 'outline' | 'ghost' }[] {
  const list: { kind: Kind; label: string; variant: 'default' | 'outline' | 'ghost' }[] = [];
  if (p.status === 'RECORDED' && rights.record) {
    list.push({ kind: 'clear', label: 'Mark cleared', variant: 'default' });
    list.push({ kind: 'bounce', label: 'Mark bounced', variant: 'outline' });
  }
  if (p.status === 'CLEARED') {
    if (rights.record) list.push({ kind: 'bounce', label: 'Mark bounced', variant: 'outline' });
    if (rights.reverse) list.push({ kind: 'reverse', label: 'Reverse payment', variant: 'ghost' });
  }
  return list;
}

/** One payment: amounts, receipt, demands it paid, and clear / bounce / reverse. */
export function PaymentDetail({ paymentId }: { paymentId: string }) {
  const { context } = useWorkspace();
  const payment = usePayment(context.organization.id, paymentId);
  if (!payment.data) return <RecordState query={payment} noun="Payment" back={BACK} />;
  return <Loaded payment={payment.data} onStale={() => void payment.refetch()} />;
}

function Loaded({ payment: p, onStale }: { payment: PaymentDto; onStale: () => void }) {
  const { context } = useWorkspace();
  const slug = context.organization.slug;
  const canRecord = useCanInProject(p.project.id, 'finance.payment.record');
  const canReverse = useCanInProject(p.project.id, 'finance.payment.reverse');
  const canView = useCanInProject(p.project.id, 'finance.payment.view');
  const canIssueReceipt = useCanInProject(p.project.id, 'finance.receipt.issue');
  const [open, setOpen] = useState<Kind | 'email' | null>(null);
  const actions = paymentActions(p, { record: canRecord, reverse: canReverse });
  // The API refuses to email receipts of bounced or reversed payments.
  const canEmail =
    canIssueReceipt && p.receipt !== null && p.status !== 'BOUNCED' && p.status !== 'REVERSED';
  const close = () => {
    setOpen(null);
  };

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <BackLink path={BACK.path} label={BACK.label} />
        <PageHeader
          title={`Payment ${p.paymentNumber}`}
          description={`${p.customer.fullName} · booking ${p.booking.bookingNumber}`}
          actions={
            actions.length > 0 || p.receipt ? (
              <>
                {p.receipt && canView ? (
                  <DownloadReceiptButton paymentId={p.id} receiptNumber={p.receipt.receiptNumber} />
                ) : null}
                {canEmail ? (
                  <Button
                    variant="outline"
                    onClick={() => {
                      setOpen('email');
                    }}
                  >
                    <Mail aria-hidden />
                    Email receipt
                  </Button>
                ) : null}
                {actions.map((a) => (
                  <Button
                    key={a.kind}
                    variant={a.variant}
                    className={a.kind === 'reverse' ? 'text-danger-text' : undefined}
                    onClick={() => {
                      setOpen(a.kind);
                    }}
                  >
                    {a.label}
                  </Button>
                ))}
              </>
            ) : null
          }
        />
        <div className="flex flex-wrap items-center gap-2">
          <PaymentStatusBadge status={p.status} />
          <span className="text-[13px] font-semibold tabular-nums">{formatMoney(p.amount)}</span>
          {p.receipt ? (
            <span className="inline-flex items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 font-mono text-xs">
              <ReceiptText aria-hidden className="size-3" />
              Receipt {p.receipt.receiptNumber}
            </span>
          ) : null}
        </div>
      </div>

      {p.status === 'RECORDED' ? (
        <p
          role="note"
          className="rounded-md bg-warning-soft px-3 py-2.5 text-[13px] text-warning-text"
        >
          Waiting for the bank to credit this {FINANCE_LABELS.paymentMode[p.mode].toLowerCase()}.
          The receipt is issued when it is marked as cleared.
        </p>
      ) : null}
      {(p.status === 'BOUNCED' || p.status === 'REVERSED') && p.statusReason ? (
        <p
          role="note"
          className="rounded-md bg-danger-soft px-3 py-2.5 text-[13px] text-danger-text"
        >
          {p.status === 'BOUNCED' ? 'Bounced' : 'Reversed'}: {p.statusReason}
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-2 lg:items-start">
        <DetailCard title="Details">
          <DetailList
            items={[
              {
                label: 'Booking',
                value: (
                  <Link
                    href={workspaceHref(slug, `/bookings/${p.booking.id}`)}
                    className="font-mono text-xs hover:text-primary hover:underline"
                  >
                    {p.booking.bookingNumber}
                  </Link>
                ),
              },
              {
                label: 'Customer',
                value: (
                  <Link
                    href={workspaceHref(slug, `/customers/${p.customer.id}`)}
                    className="hover:text-primary hover:underline"
                  >
                    {p.customer.fullName}
                  </Link>
                ),
              },
              { label: 'Mode', value: FINANCE_LABELS.paymentMode[p.mode] },
              { label: 'Reference', value: p.referenceNumber ?? '—' },
              { label: 'Bank', value: p.bankName ?? '—' },
              { label: 'Paid on', value: day(p.paymentDate) },
              {
                label: 'Received into',
                value: `${p.depositAccount.code} · ${p.depositAccount.name}`,
              },
              ...(p.clearedDate ? [{ label: 'Cleared on', value: day(p.clearedDate) }] : []),
              ...(p.bouncedDate ? [{ label: 'Bounced on', value: day(p.bouncedDate) }] : []),
              { label: 'Recorded by', value: p.recordedBy.name },
              ...(p.reversedBy ? [{ label: 'Reversed by', value: p.reversedBy.name }] : []),
              ...(p.notes ? [{ label: 'Notes', value: p.notes }] : []),
            ]}
          />
        </DetailCard>
        <DetailCard
          title="Applied to demands"
          description={`${formatMoney(p.allocatedAmount)} applied · ${formatMoney(p.unallocatedAmount)} kept as advance`}
        >
          {p.allocations.length === 0 ? (
            <p className="text-[13px] text-muted-foreground">
              Not applied to any demand: the amount is held as an advance on the booking.
            </p>
          ) : (
            <ul className="divide-y text-[13px]">
              {p.allocations.map((a) => (
                <li
                  key={`${a.invoiceId}-${a.amount}`}
                  className="flex justify-between gap-2 py-1.5"
                >
                  <Link
                    href={workspaceHref(slug, `/finance/invoices/${a.invoiceId}`)}
                    className="font-mono text-xs hover:text-primary hover:underline"
                  >
                    {a.invoiceNumber ?? 'Demand'}
                  </Link>
                  <span className="tabular-nums">
                    {a.reversed ? (
                      <span className="text-muted-foreground line-through">
                        {formatMoney(a.amount)}
                      </span>
                    ) : (
                      formatMoney(a.amount)
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </DetailCard>
      </div>

      <AttachmentList
        title="Proof of payment"
        description="Cheque photo, UPI screenshot or deposit slip — supporting evidence, not the receipt."
        category="PAYMENT_PROOF"
        entityId={p.id}
        canView={canView}
        canManage={canRecord}
        emptyText="No proof attached yet."
      />

      {p.receipt ? (
        <EmailReceiptDialog payment={p} open={open === 'email'} onClose={close} />
      ) : null}
      <ClearPaymentDialog payment={p} open={open === 'clear'} onClose={close} onStale={onStale} />
      <BouncePaymentDialog payment={p} open={open === 'bounce'} onClose={close} onStale={onStale} />
      <ReversePaymentDialog
        payment={p}
        open={open === 'reverse'}
        onClose={close}
        onStale={onStale}
      />
    </div>
  );
}
