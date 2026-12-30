'use client';

import { Ban, Landmark, Undo2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import {
  PAYABLES_LABELS,
  type VendorBillDetailDto,
  type VendorBillLineDto,
} from '@buildora/shared';
import { workspaceHref } from '@/components/layout/navigation';
import { ConfirmationDialog } from '@/components/shared/confirmation-dialog';
import { DataTable, dataTableColumns } from '@/components/shared/data-table/data-table';
import { DetailList } from '@/components/shared/details-drawer';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { ApprovalCard } from '@/features/approvals/approval-card';
import { DetailCard } from '@/features/customers/detail-card';
import { AttachmentList } from '@/features/documents/attachment-list';
import { financeErrorText, needsRefresh } from '@/features/finance/errors';
import { BackLink, RecordState } from '@/features/finance/record-state';
import { ReasonDialog } from '@/features/procurement/procurement-dialogs';
import { formatQuantity } from '@/features/stock/format';
import { useCan, useWorkspace } from '@/features/workspace/workspace-context';
import { formatDate, formatMoney } from '@/lib/format';
import { useBill, useBillAction } from './api';
import {
  BillStatusBadge,
  JournalLink,
  VendorPaymentStatusBadge,
  day,
  moneyCell,
  none,
} from './common';
import { PrepareVendorPaymentDialog } from './payment-dialogs';

const BACK = { path: '/finance/bills', label: 'Vendor bills' };

const l = dataTableColumns<VendorBillLineDto>();
const lineColumns = l.columns([
  l.display({
    id: 'what',
    header: 'Item or expense',
    cell: ({ row }) => {
      const line = row.original;
      return line.item ? (
        <span className="flex flex-col">
          <span className="font-medium">{line.item.name}</span>
          <span className="font-mono text-xs text-muted-foreground">{line.item.itemCode}</span>
        </span>
      ) : (
        <span className="flex flex-col">
          <span className="font-medium">{line.description}</span>
          <span className="text-xs text-muted-foreground">
            {line.account ? `${line.account.code} · ${line.account.name}` : null}
          </span>
        </span>
      );
    },
  }),
  l.display({
    id: 'quantity',
    header: 'Quantity',
    cell: ({ row }) =>
      row.original.quantity ? (
        <span className="tabular whitespace-nowrap">
          {formatQuantity(row.original.quantity, row.original.item?.unit)}
        </span>
      ) : (
        none
      ),
    meta: { align: 'right' },
  }),
  l.display({
    id: 'rate',
    header: 'Rate',
    cell: ({ row }) => {
      const line = row.original;
      if (!line.rate) return none;
      const differs = line.orderRate !== null && Number(line.orderRate) !== Number(line.rate);
      return (
        <span className="flex flex-col items-end">
          {moneyCell(line.rate)}
          {differs ? (
            <span className="text-xs whitespace-nowrap text-warning-text">
              Order {formatMoney(line.orderRate)}
            </span>
          ) : null}
        </span>
      );
    },
    meta: { align: 'right' },
  }),
  l.accessor('taxableValue', {
    header: 'Value',
    cell: (info) => moneyCell(info.getValue()),
    meta: { align: 'right' },
  }),
  l.display({
    id: 'gst',
    header: 'GST',
    cell: ({ row }) => {
      const line = row.original;
      const differs = line.orderGstRate !== null && line.orderGstRate !== line.gstRate;
      return (
        <span className="flex flex-col items-end">
          <span className="tabular whitespace-nowrap">
            {line.gstRate}% · {formatMoney(line.gstAmount)}
          </span>
          {differs ? (
            <span className="text-xs whitespace-nowrap text-warning-text">
              Order {line.orderGstRate}%
            </span>
          ) : null}
        </span>
      );
    },
    meta: { align: 'right' },
  }),
]);

type Payment = VendorBillDetailDto['payments'][number];
const p = dataTableColumns<Payment>();
const paymentColumns = p.columns([
  p.accessor('paymentNumber', {
    header: 'Payment',
    cell: (info) => <span className="font-mono text-[13px]">{info.getValue()}</span>,
  }),
  p.accessor('paymentDate', {
    header: 'Paid on',
    cell: (info) => (info.getValue() ? day(info.getValue()) : none),
  }),
  p.accessor('amount', {
    header: 'Amount',
    cell: (info) => moneyCell(info.getValue()),
    meta: { align: 'right' },
  }),
  p.accessor('status', {
    header: 'Status',
    cell: (info) => <VendorPaymentStatusBadge status={info.getValue()} />,
  }),
]);

/** One vendor bill: amounts with TDS, lines against the order, approval, payments, copies. */
export function BillDetail({ billId }: { billId: string }) {
  const { context } = useWorkspace();
  const bill = useBill(context.organization.id, billId);
  if (!bill.data) return <RecordState query={bill} noun="Bill" back={BACK} />;
  return <Loaded bill={bill.data} onStale={() => void bill.refetch()} />;
}

type Dialog = 'withdraw' | 'cancel' | 'pay' | null;

function Loaded({ bill: b, onStale }: { bill: VendorBillDetailDto; onStale: () => void }) {
  const { context } = useWorkspace();
  const router = useRouter();
  const slug = context.organization.slug;
  const canView = useCan('finance.bill.view');
  const canCreate = useCan('finance.bill.create');
  const canCancel = useCan('finance.bill.cancel');
  const canPay = useCan('finance.vendor_payment.create');
  const action = useBillAction(context.organization.id);
  const [dialog, setDialog] = useState<Dialog>(null);
  const close = () => {
    setDialog(null);
  };
  const pending = b.status === 'PENDING_APPROVAL';
  const mine = b.createdBy.id === context.memberId;
  const payable = Number(b.outstandingAmount) > 0;
  const cancellable = b.status === 'POSTED' && Number(b.paidAmount) === 0;

  const details: { label: string; value: ReactNode }[] = [
    {
      label: 'Vendor',
      value: (
        <>
          {b.vendor.name} <span className="whitespace-nowrap">({b.vendor.vendorCode})</span>
        </>
      ),
    },
    { label: 'Supplier’s invoice', value: b.supplierInvoiceNumber },
    { label: 'Invoice date', value: day(b.invoiceDate) },
    { label: 'Due', value: b.dueDate ? day(b.dueDate) : none },
    {
      label: 'Purchase order',
      value: b.purchaseOrder ? (
        <Link
          href={workspaceHref(slug, `/procurement/orders/${b.purchaseOrder.id}`)}
          className="font-medium text-primary hover:underline"
        >
          {b.purchaseOrder.poNumber}
        </Link>
      ) : (
        'None (billed directly)'
      ),
    },
    { label: 'Project', value: b.project?.name ?? 'Organization cost' },
    ...(b.approvalReason ? [{ label: 'Needs approval because', value: b.approvalReason }] : []),
    ...(b.rejectionReason ? [{ label: 'Rejection reason', value: b.rejectionReason }] : []),
    ...(b.cancelReason ? [{ label: 'Cancelled because', value: b.cancelReason }] : []),
    {
      label: 'Recorded by',
      value: `${b.createdBy.name}, ${formatDate(b.createdAt, { withTime: true })}`,
    },
    { label: 'Ledger entry', value: <JournalLink journal={b.journal} /> },
    ...(b.cancellationJournal
      ? [{ label: 'Cancellation entry', value: <JournalLink journal={b.cancellationJournal} /> }]
      : []),
    { label: 'Notes', value: b.notes ?? none },
  ];

  const amounts: { label: string; value: ReactNode }[] = [
    { label: 'Taxable value', value: moneyCell(b.taxableValue) },
    { label: 'GST', value: moneyCell(b.gstAmount) },
    { label: 'Invoice total', value: moneyCell(b.total) },
    {
      label: b.tdsSection
        ? `TDS (${PAYABLES_LABELS.tdsSection[b.tdsSection]}, ${b.tdsRate}%)`
        : 'TDS',
      value: b.tdsSection ? <>− {moneyCell(b.tdsAmount)}</> : 'None',
    },
    {
      label: 'Owed to the vendor',
      value: <span className="tabular font-semibold">{formatMoney(b.payableAmount)}</span>,
    },
    { label: 'Paid', value: moneyCell(b.paidAmount) },
    ...(b.status === 'POSTED' || b.status === 'PARTIALLY_PAID'
      ? [{ label: 'Left to pay (not in a payment yet)', value: moneyCell(b.outstandingAmount) }]
      : []),
  ];

  const fail = (e: unknown, fallback: string) => {
    toast.error(financeErrorText(e, fallback));
    if (needsRefresh(e)) onStale();
  };

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <BackLink path={BACK.path} label={BACK.label} />
        <PageHeader
          title={`${b.billNumber} · ${b.vendor.name}`}
          description={`${PAYABLES_LABELS.billKind[b.kind]} · invoice ${b.supplierInvoiceNumber}`}
          actions={
            <>
              <BillStatusBadge status={b.status} />
              {cancellable && canCancel ? (
                <Button
                  variant="outline"
                  onClick={() => {
                    setDialog('cancel');
                  }}
                >
                  <Ban aria-hidden /> Cancel bill
                </Button>
              ) : null}
              {payable && canPay ? (
                <Button
                  onClick={() => {
                    setDialog('pay');
                  }}
                >
                  <Landmark aria-hidden /> Prepare payment
                </Button>
              ) : null}
            </>
          }
        />
      </div>
      {b.approval ? (
        <ApprovalCard
          approval={b.approval}
          approveDescription="The bill is then posted to the ledger and can be paid."
          actions={
            pending && mine && canCreate ? (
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
      <div className="grid gap-6 lg:grid-cols-2">
        <DetailCard title="Details">
          <DetailList items={details} />
        </DetailCard>
        <DetailCard title="Amounts">
          <DetailList items={amounts} />
        </DetailCard>
      </div>
      <DataTable
        caption={`Lines on ${b.billNumber}`}
        columns={lineColumns}
        data={b.lines}
        getRowId={(x) => x.id}
        enableSorting={false}
        pagination={false}
      />
      {b.payments.length > 0 ? (
        <section className="space-y-3" aria-labelledby="bill-payments-heading">
          <h2 id="bill-payments-heading" className="text-base font-semibold">
            Payments
          </h2>
          <DataTable
            caption={`Payments against ${b.billNumber}`}
            columns={paymentColumns}
            data={b.payments}
            getRowId={(x) => x.id}
            enableSorting={false}
            pagination={false}
            onRowClick={(x) => {
              router.push(workspaceHref(slug, `/finance/vendor-payments/${x.id}`));
            }}
          />
        </section>
      ) : null}
      <AttachmentList
        title="Invoice copy"
        description="The supplier’s invoice as received (PDF or photo)."
        category="VENDOR_BILL_COPY"
        entityId={b.id}
        canView={canView}
        canManage={canCreate}
      />

      {dialog === 'pay' ? (
        <PrepareVendorPaymentDialog
          open
          vendorId={b.vendor.id}
          onClose={close}
          onCreated={(payment) => {
            router.push(workspaceHref(slug, `/finance/vendor-payments/${payment.id}`));
          }}
        />
      ) : null}
      {dialog === 'cancel' ? (
        <ReasonDialog
          open
          title={`Cancel ${b.billNumber}?`}
          description="Its ledger entry is reversed and anything billed on the purchase order can be billed again."
          submitLabel="Cancel bill"
          version={b.version}
          onClose={close}
          onSubmit={async (input) => {
            await action.mutateAsync({ id: b.id, kind: 'cancel', input });
            toast.success(`${b.billNumber} cancelled`);
          }}
        />
      ) : null}
      <ConfirmationDialog
        open={dialog === 'withdraw'}
        onOpenChange={(next) => {
          if (!next) close();
        }}
        title={`Withdraw ${b.billNumber}?`}
        description="Nobody will be able to approve it any more. Record it again if it is still needed."
        confirmLabel="Withdraw"
        onConfirm={async () => {
          try {
            await action.mutateAsync({
              id: b.id,
              kind: 'withdraw',
              input: { version: b.version },
            });
            toast.success(`${b.billNumber} withdrawn`);
          } catch (e) {
            fail(e, 'Could not withdraw the bill.');
            throw e;
          }
        }}
      />
    </div>
  );
}
