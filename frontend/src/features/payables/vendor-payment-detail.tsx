'use client';

import { Ban, CheckCircle2, RotateCcw, Undo2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { FINANCE_LABELS, type VendorPaymentDetailDto } from '@buildora/shared';
import { workspaceHref } from '@/components/layout/navigation';
import { ConfirmationDialog } from '@/components/shared/confirmation-dialog';
import { DataTable, dataTableColumns } from '@/components/shared/data-table/data-table';
import { DetailList } from '@/components/shared/details-drawer';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { ApprovalCard } from '@/features/approvals/approval-card';
import { DetailCard } from '@/features/customers/detail-card';
import { financeErrorText, needsRefresh } from '@/features/finance/errors';
import { BackLink, RecordState } from '@/features/finance/record-state';
import { ReasonDialog } from '@/features/procurement/procurement-dialogs';
import { useCan, useWorkspace } from '@/features/workspace/workspace-context';
import { formatDate, formatMoney } from '@/lib/format';
import { useVendorPayment, useVendorPaymentAction } from './api';
import { JournalLink, VendorPaymentStatusBadge, day, moneyCell, none } from './common';
import { MarkPaidDialog, isBankTransfer } from './payment-dialogs';

const BACK = { path: '/finance/vendor-payments', label: 'Vendor payments' };

type Allocation = VendorPaymentDetailDto['allocations'][number];
const a = dataTableColumns<Allocation>();
const allocationColumns = a.columns([
  a.display({
    id: 'bill',
    header: 'Bill',
    cell: ({ row }) => (
      <span className="flex flex-col">
        <span className="font-mono text-[13px]">{row.original.bill.billNumber}</span>
        <span className="text-xs text-muted-foreground">
          Invoice {row.original.bill.supplierInvoiceNumber}
        </span>
      </span>
    ),
  }),
  a.accessor('amount', {
    header: 'Amount',
    cell: (info) => moneyCell(info.getValue()),
    meta: { align: 'right' },
  }),
]);

/** One vendor payment: bills it pays, approval, then paid (with reference) or reversed. */
export function VendorPaymentDetail({ paymentId }: { paymentId: string }) {
  const { context } = useWorkspace();
  const payment = useVendorPayment(context.organization.id, paymentId);
  if (!payment.data) return <RecordState query={payment} noun="Payment" back={BACK} />;
  return <Loaded payment={payment.data} onStale={() => void payment.refetch()} />;
}

type Dialog = 'withdraw' | 'cancel' | 'paid' | 'reverse' | null;

function Loaded({ payment: p, onStale }: { payment: VendorPaymentDetailDto; onStale: () => void }) {
  const { context } = useWorkspace();
  const router = useRouter();
  const slug = context.organization.slug;
  const canCreate = useCan('finance.vendor_payment.create');
  const canPay = useCan('finance.vendor_payment.pay');
  const canReverse = useCan('finance.vendor_payment.reverse');
  const action = useVendorPaymentAction(context.organization.id);
  const [dialog, setDialog] = useState<Dialog>(null);
  const close = () => {
    setDialog(null);
  };
  const mine = p.createdBy.id === context.memberId;
  // The API refuses a reversal by the person who marked it paid (four eyes).
  const paidByMe = p.paidBy?.id === context.memberId;

  const details: { label: string; value: ReactNode }[] = [
    {
      label: 'Vendor',
      value: (
        <>
          {p.vendor.name} <span className="whitespace-nowrap">({p.vendor.vendorCode})</span>
        </>
      ),
    },
    {
      label: 'Amount',
      value: <span className="tabular font-semibold">{formatMoney(p.amount)}</span>,
    },
    { label: 'Paid by', value: FINANCE_LABELS.paymentMode[p.mode] },
    { label: 'Paid from', value: `${p.paidFrom.code} · ${p.paidFrom.name}` },
    ...(isBankTransfer(p.mode)
      ? [
          {
            label: 'To bank account',
            value: p.bankAccount
              ? `${p.bankAccount.bankName} · ${p.bankAccount.ifsc} · ending ${p.bankAccount.accountLast4}`
              : none,
          },
        ]
      : []),
    { label: 'Payment date', value: p.paymentDate ? day(p.paymentDate) : 'Not paid yet' },
    { label: 'Reference', value: p.referenceNumber ?? none },
    {
      label: 'Prepared by',
      value: `${p.createdBy.name}, ${formatDate(p.createdAt, { withTime: true })}`,
    },
    ...(p.paidBy && p.paidAt
      ? [
          {
            label: 'Marked paid by',
            value: `${p.paidBy.name}, ${formatDate(p.paidAt, { withTime: true })}`,
          },
        ]
      : []),
    ...(p.reversedBy ? [{ label: 'Reversed by', value: p.reversedBy.name }] : []),
    ...(p.statusReason ? [{ label: 'Reason', value: p.statusReason }] : []),
    { label: 'Ledger entry', value: <JournalLink journal={p.journal} /> },
    ...(p.reversalJournal
      ? [{ label: 'Reversal entry', value: <JournalLink journal={p.reversalJournal} /> }]
      : []),
    { label: 'Notes', value: p.notes ?? none },
  ];

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <BackLink path={BACK.path} label={BACK.label} />
        <PageHeader
          title={`${p.paymentNumber} · ${p.vendor.name}`}
          actions={
            <>
              <VendorPaymentStatusBadge status={p.status} />
              {p.status === 'APPROVED' && canPay ? (
                <>
                  <Button
                    variant="outline"
                    onClick={() => {
                      setDialog('cancel');
                    }}
                  >
                    <Ban aria-hidden /> Cancel
                  </Button>
                  <Button
                    onClick={() => {
                      setDialog('paid');
                    }}
                  >
                    <CheckCircle2 aria-hidden /> Mark as paid
                  </Button>
                </>
              ) : null}
              {p.status === 'PAID' && canReverse && !paidByMe ? (
                <Button
                  variant="outline"
                  onClick={() => {
                    setDialog('reverse');
                  }}
                >
                  <RotateCcw aria-hidden /> Reverse payment
                </Button>
              ) : null}
            </>
          }
        />
      </div>
      {p.approval ? (
        <ApprovalCard
          approval={p.approval}
          approveDescription="The payment can then be sent from the bank and marked as paid."
          actions={
            p.status === 'PENDING_APPROVAL' && mine && canCreate ? (
              <Button
                variant="outline"
                onClick={() => {
                  setDialog('withdraw');
                }}
              >
                <Undo2 aria-hidden /> Withdraw
              </Button>
            ) : null
          }
        />
      ) : null}
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <DetailCard title="Details">
          <DetailList items={details} />
        </DetailCard>
        <DataTable
          caption={`Bills paid by ${p.paymentNumber}`}
          columns={allocationColumns}
          data={p.allocations}
          getRowId={(x) => x.bill.id}
          enableSorting={false}
          pagination={false}
          onRowClick={(x) => {
            router.push(workspaceHref(slug, `/finance/bills/${x.bill.id}`));
          }}
        />
      </div>

      {dialog === 'paid' ? <MarkPaidDialog payment={p} open onClose={close} /> : null}
      {dialog === 'cancel' || dialog === 'reverse' ? (
        <ReasonDialog
          open
          title={dialog === 'cancel' ? `Cancel ${p.paymentNumber}?` : `Reverse ${p.paymentNumber}?`}
          description={
            dialog === 'cancel'
              ? 'The money was not sent. The bills become payable again.'
              : 'The money came back or was paid in error. The ledger entry is reversed and the bills become payable again.'
          }
          submitLabel={dialog === 'cancel' ? 'Cancel payment' : 'Reverse payment'}
          version={p.version}
          onClose={close}
          onSubmit={async (input) => {
            await action.mutateAsync({ id: p.id, kind: dialog, input });
            toast.success(`${p.paymentNumber} ${dialog === 'cancel' ? 'cancelled' : 'reversed'}`);
          }}
        />
      ) : null}
      <ConfirmationDialog
        open={dialog === 'withdraw'}
        onOpenChange={(next) => {
          if (!next) close();
        }}
        title={`Withdraw ${p.paymentNumber}?`}
        description="Nobody will be able to approve it any more; its bills become payable again."
        confirmLabel="Withdraw"
        onConfirm={async () => {
          try {
            await action.mutateAsync({
              id: p.id,
              kind: 'withdraw',
              input: { version: p.version },
            });
            toast.success(`${p.paymentNumber} withdrawn`);
          } catch (e) {
            toast.error(financeErrorText(e, 'Could not withdraw the payment.'));
            if (needsRefresh(e)) onStale();
            throw e;
          }
        }}
      />
    </div>
  );
}
