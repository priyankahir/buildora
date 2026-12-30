'use client';

import { Ban, Lock, PackageCheck, ReceiptText, SearchX, Send, Undo2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import {
  PROCUREMENT_LABELS,
  type PurchaseOrderDetailDto,
  type PurchaseOrderStatus,
} from '@buildora/shared';
import { workspaceHref } from '@/components/layout/navigation';
import { ConfirmationDialog } from '@/components/shared/confirmation-dialog';
import { DataTable, dataTableColumns } from '@/components/shared/data-table/data-table';
import { DetailList } from '@/components/shared/details-drawer';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState, ErrorState } from '@/components/shared/states';
import { StatusBadge } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ApprovalCard } from '@/features/approvals/approval-card';
import { DetailCard } from '@/features/customers/detail-card';
import { errorCode, errorText, isInvalidState, isStaleWrite } from '@/features/customers/errors';
import { PdfButton } from '@/features/documents/pdf-button';
import { PurchaseBillDialog, hasBillable } from '@/features/payables/bill-dialogs';
import { BillStatusBadge } from '@/features/payables/common';
import { formatQuantity } from '@/features/stock/format';
import { useCan, useWorkspace } from '@/features/workspace/workspace-context';
import { formatDate, formatMoney } from '@/lib/format';
import {
  useOrderAction,
  useOrderReasonAction,
  usePurchaseOrder,
  useRefreshProcurement,
} from './api';
import { ReasonDialog, ReceiveGoodsDialog } from './procurement-dialogs';
import { BackToProcurement } from './request-detail';

type Line = PurchaseOrderDetailDto['lines'][number];
type Receipt = PurchaseOrderDetailDto['receipts'][number];
type Bill = NonNullable<PurchaseOrderDetailDto['bills']>[number];

const none = <span className="font-normal text-muted-foreground">—</span>;
const STALE = 'Someone else changed this order meanwhile. The latest state is now shown.';
const PRINTABLE: PurchaseOrderStatus[] = ['APPROVED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED'];
const OPEN: PurchaseOrderStatus[] = ['APPROVED', 'PARTIALLY_RECEIVED'];
/** Bills can be recorded once goods arrive, also after the order is complete or closed. */
const BILLABLE: PurchaseOrderStatus[] = ['APPROVED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED'];

const qtyCell = (value: string, l: Line) => (
  <span className="tabular whitespace-nowrap">{formatQuantity(value, l.item.unit)}</span>
);
const moneyCell = (value: string) => <span className="tabular">{formatMoney(value)}</span>;

const h = dataTableColumns<Line>();
const lineColumns = h.columns([
  h.display({
    id: 'item',
    header: 'Item',
    cell: ({ row }) => (
      <span className="flex flex-col">
        <span className="font-medium">{row.original.item.name}</span>
        <span className="font-mono text-xs text-muted-foreground">
          {row.original.item.itemCode}
        </span>
      </span>
    ),
  }),
  h.display({
    id: 'quantity',
    header: 'Ordered',
    cell: ({ row }) => qtyCell(row.original.quantity, row.original),
    meta: { align: 'right' },
  }),
  h.display({
    id: 'rate',
    header: 'Rate',
    cell: ({ row }) => moneyCell(row.original.rate),
    meta: { align: 'right' },
  }),
  h.display({
    id: 'gst',
    header: 'GST',
    cell: ({ row }) => (
      <span className="tabular whitespace-nowrap">
        {row.original.gstRate}% · {formatMoney(row.original.gstAmount)}
      </span>
    ),
    meta: { align: 'right' },
  }),
  h.display({
    id: 'total',
    header: 'Total',
    cell: ({ row }) => moneyCell(row.original.total),
    meta: { align: 'right' },
  }),
  h.display({
    id: 'received',
    header: 'Received',
    cell: ({ row }) => qtyCell(row.original.receivedQuantity, row.original),
    meta: { align: 'right' },
  }),
  h.display({
    id: 'rejected',
    header: 'Rejected',
    cell: ({ row }) =>
      row.original.rejectedQuantity === '0.000'
        ? none
        : qtyCell(row.original.rejectedQuantity, row.original),
    meta: { align: 'right' },
  }),
  h.display({
    id: 'billed',
    header: 'Billed',
    cell: ({ row }) =>
      row.original.billedQuantity === '0.000'
        ? none
        : qtyCell(row.original.billedQuantity, row.original),
    meta: { align: 'right' },
  }),
]);

const b = dataTableColumns<Bill>();
const billColumns = b.columns([
  b.accessor('billNumber', {
    header: 'Bill',
    cell: (info) => <span className="font-mono text-[13px]">{info.getValue()}</span>,
  }),
  b.accessor('supplierInvoiceNumber', { header: 'Supplier’s invoice' }),
  b.accessor('total', {
    header: 'Total',
    cell: (info) => moneyCell(info.getValue()),
    meta: { align: 'right' },
  }),
  b.accessor('status', {
    header: 'Status',
    cell: (info) => <BillStatusBadge status={info.getValue()} />,
  }),
]);

const r = dataTableColumns<Receipt>();
const receiptColumns = r.columns([
  r.accessor('documentNumber', {
    header: 'Receipt',
    cell: (info) => <span className="font-mono text-[13px]">{info.getValue()}</span>,
  }),
  r.accessor('documentDate', { header: 'Date', cell: (info) => formatDate(info.getValue()) }),
  r.accessor('deliveryNote', { header: 'Delivery note', cell: (info) => info.getValue() ?? none }),
  r.display({
    id: 'value',
    header: 'Value',
    cell: ({ row }) => (row.original.totalValue ? moneyCell(row.original.totalValue) : none),
    meta: { align: 'right' },
  }),
  r.display({ id: 'by', header: 'Received by', cell: ({ row }) => row.original.receivedBy.name }),
]);

type Dialog = 'receive' | 'bill' | 'issue' | 'withdraw' | 'cancel' | 'close' | null;

export function PurchaseOrderDetail({ orderId }: { orderId: string }) {
  const { context } = useWorkspace();
  const router = useRouter();
  const orgId = context.organization.id;
  const slug = context.organization.slug;
  const canView = useCan('procurement.po.view');
  const canCreate = useCan('procurement.po.create');
  const canCancel = useCan('procurement.po.cancel');
  const canReceive = useCan('procurement.grn.create');
  const canBill = useCan('finance.bill.create');
  const query = usePurchaseOrder(orgId, orderId);
  const action = useOrderAction(orgId);
  const reasonAction = useOrderReasonAction(orgId);
  const refresh = useRefreshProcurement(orgId);
  const [dialog, setDialog] = useState<Dialog>(null);
  const closeDialog = () => {
    setDialog(null);
  };

  if (!canView || (query.isError && errorCode(query.error) === 'NOT_FOUND')) {
    return (
      <div className="space-y-4">
        <BackToProcurement tab="orders" />
        <EmptyState
          icon={SearchX}
          title="Purchase order not found"
          description="It does not exist, or you do not have access to purchase orders."
        />
      </div>
    );
  }
  if (query.isError) {
    return (
      <div className="space-y-4">
        <BackToProcurement tab="orders" />
        <ErrorState
          message={errorText(query.error, 'Could not load the order.')}
          onRetry={() => void query.refetch()}
        />
      </div>
    );
  }
  const order = query.data;
  if (!order) {
    return (
      <div className="space-y-4" aria-busy="true">
        <BackToProcurement tab="orders" />
        <Skeleton className="h-10 w-72" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  const pending = order.status === 'PENDING_APPROVAL';
  const open = OPEN.includes(order.status);
  const mine = order.createdBy.id === context.memberId;

  const details: { label: string; value: ReactNode }[] = [
    {
      label: 'Supplier',
      value: (
        <>
          {order.vendor.name} <span className="whitespace-nowrap">({order.vendor.vendorCode})</span>
        </>
      ),
    },
    {
      label: 'Purchase request',
      value: (
        <Link
          href={workspaceHref(slug, `/procurement/requests/${order.request.id}`)}
          className="font-medium text-primary hover:underline"
        >
          {order.request.requestNumber}
        </Link>
      ),
    },
    { label: 'Quotation', value: order.quotation?.quotationNumber ?? 'Ordered directly' },
    { label: 'Deliver to', value: `${order.warehouse.code} · ${order.warehouse.name}` },
    { label: 'Project', value: order.project?.name ?? 'General stock' },
    { label: 'Order date', value: formatDate(order.orderDate) },
    {
      label: 'Expected delivery',
      value: order.expectedDate ? formatDate(order.expectedDate) : none,
    },
    { label: 'Payment terms', value: order.paymentTerms ?? none },
    {
      label: 'Sent to supplier',
      value: order.issuedAt ? formatDate(order.issuedAt, { withTime: true }) : 'Not yet',
    },
    {
      label: 'Raised by',
      value: `${order.createdBy.name}, ${formatDate(order.createdAt, { withTime: true })}`,
    },
    ...(order.rejectionReason ? [{ label: 'Rejection reason', value: order.rejectionReason }] : []),
    ...(order.closedReason ? [{ label: 'Closed because', value: order.closedReason }] : []),
    { label: 'Taxable value', value: moneyCell(order.taxableValue) },
    { label: 'GST', value: moneyCell(order.gstAmount) },
    {
      label: 'Total',
      value: <span className="tabular font-semibold">{formatMoney(order.total)}</span>,
    },
    { label: 'Notes', value: order.notes ?? none },
  ];

  const run = async (fn: () => Promise<unknown>, done: string, fallback: string) => {
    try {
      await fn();
      toast.success(done);
    } catch (e) {
      toast.error(isStaleWrite(e) ? STALE : errorText(e, fallback));
      if (isStaleWrite(e) || isInvalidState(e)) await refresh();
      throw e;
    }
  };

  return (
    <div className="space-y-6">
      <BackToProcurement tab="orders" />
      <PageHeader
        title={`${order.poNumber} · ${order.vendor.name}`}
        actions={
          <>
            <StatusBadge
              status={order.status}
              label={PROCUREMENT_LABELS.orderStatus[order.status]}
            />
            {PRINTABLE.includes(order.status) ? (
              <PdfButton
                path={`/organization/procurement/orders/${order.id}/purchase-order.pdf`}
                label="Purchase order PDF"
                ariaLabel={`Download ${order.poNumber} as PDF`}
                fallbackName={`${order.poNumber}.pdf`}
                variant="outline"
              />
            ) : null}
            {open && canCreate && !order.issuedAt ? (
              <Button
                variant="outline"
                onClick={() => {
                  setDialog('issue');
                }}
              >
                <Send aria-hidden /> Mark as sent
              </Button>
            ) : null}
            {order.status === 'APPROVED' && canCancel ? (
              <Button
                variant="outline"
                onClick={() => {
                  setDialog('cancel');
                }}
              >
                <Ban aria-hidden /> Cancel order
              </Button>
            ) : null}
            {order.status === 'PARTIALLY_RECEIVED' && canCancel ? (
              <Button
                variant="outline"
                onClick={() => {
                  setDialog('close');
                }}
              >
                <Lock aria-hidden /> Close order
              </Button>
            ) : null}
            {BILLABLE.includes(order.status) && canBill && hasBillable(order) ? (
              <Button
                variant={open && canReceive ? 'outline' : 'default'}
                onClick={() => {
                  setDialog('bill');
                }}
              >
                <ReceiptText aria-hidden /> Record bill
              </Button>
            ) : null}
            {open && canReceive ? (
              <Button
                onClick={() => {
                  setDialog('receive');
                }}
              >
                <PackageCheck aria-hidden /> Receive goods
              </Button>
            ) : null}
          </>
        }
      />
      {order.approval ? (
        <ApprovalCard
          approval={order.approval}
          approveDescription="The order can then be sent to the supplier and goods received against it."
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
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <DetailCard title="Details">
          <DetailList items={details} />
        </DetailCard>
        <DataTable
          caption={`Items on ${order.poNumber}`}
          columns={lineColumns}
          data={order.lines}
          getRowId={(l) => l.id}
          enableSorting={false}
          pagination={false}
        />
      </div>
      {order.receipts.length > 0 ? (
        <section className="space-y-3" aria-labelledby="receipts-heading">
          <h2 id="receipts-heading" className="text-base font-semibold">
            Goods receipts
          </h2>
          <DataTable
            caption={`Goods received against ${order.poNumber}`}
            columns={receiptColumns}
            data={order.receipts}
            getRowId={(x) => x.id}
            enableSorting={false}
            pagination={false}
            onRowClick={(x) => {
              router.push(workspaceHref(slug, `/inventory/movements/${x.id}`));
            }}
          />
        </section>
      ) : null}

      {order.bills && order.bills.length > 0 ? (
        <section className="space-y-3" aria-labelledby="bills-heading">
          <h2 id="bills-heading" className="text-base font-semibold">
            Supplier bills
          </h2>
          <DataTable
            caption={`Bills recorded against ${order.poNumber}`}
            columns={billColumns}
            data={order.bills}
            getRowId={(x) => x.id}
            enableSorting={false}
            pagination={false}
            onRowClick={(x) => {
              router.push(workspaceHref(slug, `/finance/bills/${x.id}`));
            }}
          />
        </section>
      ) : null}

      {dialog === 'bill' ? (
        <PurchaseBillDialog
          order={order}
          open
          onClose={closeDialog}
          onCreated={(bill) => {
            router.push(workspaceHref(slug, `/finance/bills/${bill.id}`));
          }}
        />
      ) : null}
      {dialog === 'receive' ? (
        <ReceiveGoodsDialog order={order} open onClose={closeDialog} />
      ) : null}
      {dialog === 'cancel' || dialog === 'close' ? (
        <ReasonDialog
          open
          title={dialog === 'cancel' ? `Cancel ${order.poNumber}?` : `Close ${order.poNumber}?`}
          description={
            dialog === 'cancel'
              ? 'Tell the supplier separately. The quantities can then be ordered again.'
              : 'Stop waiting for the rest. What has not arrived can be ordered again.'
          }
          submitLabel={dialog === 'cancel' ? 'Cancel order' : 'Close order'}
          version={order.version}
          onClose={closeDialog}
          onSubmit={async (input) => {
            await reasonAction.mutateAsync({ id: order.id, action: dialog, input });
            toast.success(`${order.poNumber} ${dialog === 'cancel' ? 'cancelled' : 'closed'}`);
          }}
        />
      ) : null}
      <ConfirmationDialog
        open={dialog === 'issue'}
        onOpenChange={(next) => {
          if (!next) closeDialog();
        }}
        title={`Mark ${order.poNumber} as sent?`}
        description="Record that the order went to the supplier (by email, WhatsApp or in person)."
        confirmLabel="Mark as sent"
        onConfirm={() =>
          run(
            () =>
              action.mutateAsync({
                id: order.id,
                action: 'issue',
                input: { version: order.version },
              }),
            `${order.poNumber} marked as sent`,
            'Could not update the order.',
          )
        }
      />
      <ConfirmationDialog
        open={dialog === 'withdraw'}
        onOpenChange={(next) => {
          if (!next) closeDialog();
        }}
        title={`Withdraw ${order.poNumber}?`}
        description="Nobody will be able to approve it any more; its quantities can be ordered again."
        confirmLabel="Withdraw"
        onConfirm={() =>
          run(
            () =>
              action.mutateAsync({
                id: order.id,
                action: 'withdraw',
                input: { version: order.version },
              }),
            `${order.poNumber} withdrawn`,
            'Could not withdraw the order.',
          )
        }
      />
    </div>
  );
}
