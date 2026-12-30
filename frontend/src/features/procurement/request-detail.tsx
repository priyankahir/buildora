'use client';

import { ArrowLeft, FileText, Lock, Plus, SearchX, ShoppingCart, Undo2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import {
  PROCUREMENT_LABELS,
  type PermissionKey,
  type PurchaseRequestDetailDto,
  type QuotationDto,
} from '@buildora/shared';
import { workspaceHref } from '@/components/layout/navigation';
import { ConfirmationDialog } from '@/components/shared/confirmation-dialog';
import { DataTable, dataTableColumns } from '@/components/shared/data-table/data-table';
import { DetailList } from '@/components/shared/details-drawer';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState, ErrorState } from '@/components/shared/states';
import { StatusBadge } from '@/components/shared/status-badge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ApprovalCard } from '@/features/approvals/approval-card';
import { DetailCard } from '@/features/customers/detail-card';
import { errorCode, errorText, isInvalidState, isStaleWrite } from '@/features/customers/errors';
import { formatQuantity } from '@/features/stock/format';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { formatDate, formatMoney } from '@/lib/format';
import {
  useCancelQuotation,
  useClosePurchaseRequest,
  usePurchaseRequest,
  useQuotations,
  useRefreshProcurement,
  useWithdrawPurchaseRequest,
} from './api';
import { PurchaseOrderDialog, QuotationDialog, ReasonDialog } from './procurement-dialogs';
import { compareDecimal, quantityGreater, remainingToOrder } from './quantities';

type Line = PurchaseRequestDetailDto['lines'][number];
type OrderRef = PurchaseRequestDetailDto['orders'][number];

const none = <span className="font-normal text-muted-foreground">—</span>;
const STALE = 'Someone else changed this request meanwhile. The latest state is now shown.';

/** Organization-wide or in the request's project (the API checks the same). */
function useCanFor(projectId: string | null) {
  const { context, permissions } = useWorkspace();
  return (key: PermissionKey) =>
    permissions.has(key) ||
    (projectId !== null && (context.projectPermissions[projectId] ?? []).includes(key));
}

export function BackToProcurement({ tab }: { tab?: 'orders' }) {
  const { context } = useWorkspace();
  return (
    <Link
      href={workspaceHref(context.organization.slug, `/procurement${tab ? '?tab=orders' : ''}`)}
      className="inline-flex items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft aria-hidden className="size-4" /> Procurement
    </Link>
  );
}

const h = dataTableColumns<Line>();
const lineColumns = h.columns([
  h.accessor('lineNo', {
    header: '#',
    cell: (info) => <span className="tabular">{info.getValue()}</span>,
  }),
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
    header: 'Requested',
    cell: ({ row }) => (
      <span className="tabular whitespace-nowrap">
        {formatQuantity(row.original.quantity, row.original.item.unit)}
      </span>
    ),
    meta: { align: 'right' },
  }),
  h.display({
    id: 'estimatedRate',
    header: 'Expected rate',
    cell: ({ row }) =>
      row.original.estimatedRate ? (
        <span className="tabular">{formatMoney(row.original.estimatedRate)}</span>
      ) : (
        none
      ),
    meta: { align: 'right' },
  }),
  h.display({
    id: 'ordered',
    header: 'Ordered',
    cell: ({ row }) => (
      <span className="tabular whitespace-nowrap">
        {formatQuantity(row.original.orderedQuantity, row.original.item.unit)}
      </span>
    ),
    meta: { align: 'right' },
  }),
  h.display({
    id: 'received',
    header: 'Received',
    cell: ({ row }) => (
      <span className="tabular whitespace-nowrap">
        {formatQuantity(row.original.receivedQuantity, row.original.item.unit)}
      </span>
    ),
    meta: { align: 'right' },
  }),
]);

const o = dataTableColumns<OrderRef>();
const orderColumns = o.columns([
  o.accessor('poNumber', {
    header: 'Order',
    cell: (info) => <span className="font-mono text-[13px]">{info.getValue()}</span>,
  }),
  o.accessor('vendorName', { header: 'Supplier' }),
  o.display({
    id: 'status',
    header: 'Status',
    cell: ({ row }) => (
      <StatusBadge
        status={row.original.status}
        label={PROCUREMENT_LABELS.orderStatus[row.original.status]}
      />
    ),
  }),
  o.display({
    id: 'total',
    header: 'Total',
    cell: ({ row }) => <span className="tabular">{formatMoney(row.original.total)}</span>,
    meta: { align: 'right' },
  }),
]);

/**
 * Quotations side by side: one row per requested item, one column per supplier. The
 * lowest rate for each item (before GST) is marked in words, not only by colour.
 */
function QuotationComparison({
  request,
  quotations,
  canOrder,
  canManage,
  onOrder,
  onCancel,
}: {
  request: PurchaseRequestDetailDto;
  quotations: QuotationDto[];
  canOrder: boolean;
  canManage: boolean;
  onOrder: (q: QuotationDto) => void;
  onCancel: (q: QuotationDto) => void;
}) {
  const live = quotations.filter((q) => q.status !== 'CANCELLED');
  const lowest = new Map<string, string>();
  for (const l of request.lines) {
    const rates = live.flatMap((q) => q.lines.filter((ql) => ql.requestLineId === l.id));
    const best = rates.reduce<(typeof rates)[number] | null>(
      (min, r) => (!min || compareDecimal(r.rate, min.rate) < 0 ? r : min),
      null,
    );
    if (best && rates.length > 1) lowest.set(l.id, best.rate);
  }
  const cell = (q: QuotationDto, l: Line): ReactNode => {
    const ql = q.lines.find((x) => x.requestLineId === l.id);
    if (!ql) return <span className="text-muted-foreground">Not quoted</span>;
    const best = q.status !== 'CANCELLED' && lowest.get(l.id) === ql.rate;
    return (
      <span className="flex flex-col items-end gap-0.5">
        <span className="tabular font-medium">{formatMoney(ql.rate)}</span>
        <span className="text-xs text-muted-foreground">
          + GST {ql.gstRate}% · <span className="tabular">{formatMoney(ql.total)}</span>
        </span>
        {best ? (
          <Badge variant="secondary" className="text-success-text">
            Lowest rate
          </Badge>
        ) : null}
      </span>
    );
  };

  return (
    <div className="overflow-x-auto rounded-lg border bg-card">
      <table className="w-full min-w-[36rem] text-sm">
        <caption className="sr-only">
          Quotations for {request.requestNumber}, compared by item
        </caption>
        <thead>
          <tr className="border-b bg-muted/40 text-left">
            <th scope="col" className="px-3 py-2 font-medium">
              Item
            </th>
            {quotations.map((q) => (
              <th key={q.id} scope="col" className="px-3 py-2 text-right align-top font-medium">
                <span className="flex flex-col items-end gap-1">
                  <span>{q.vendor.name}</span>
                  <span className="font-mono text-xs font-normal text-muted-foreground">
                    {q.quotationNumber}
                    {q.vendorReference ? ` · ${q.vendorReference}` : ''}
                  </span>
                  <StatusBadge
                    status={q.status}
                    label={PROCUREMENT_LABELS.quotationStatus[q.status]}
                  />
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {request.lines.map((l) => (
            <tr key={l.id} className="border-b">
              <th scope="row" className="px-3 py-2 text-left align-top font-normal">
                <span className="font-medium">{l.item.name}</span>
                <span className="block text-xs text-muted-foreground">
                  {formatQuantity(l.quantity, l.item.unit)}
                </span>
              </th>
              {quotations.map((q) => (
                <td key={q.id} className="px-3 py-2 text-right align-top">
                  {cell(q, l)}
                </td>
              ))}
            </tr>
          ))}
          <tr className="border-b">
            <th scope="row" className="px-3 py-2 text-left font-medium">
              Total with GST
            </th>
            {quotations.map((q) => (
              <td key={q.id} className="tabular px-3 py-2 text-right font-semibold">
                {formatMoney(q.total)}
              </td>
            ))}
          </tr>
          <tr className="border-b">
            <th scope="row" className="px-3 py-2 text-left font-normal text-muted-foreground">
              Delivery · valid until
            </th>
            {quotations.map((q) => (
              <td key={q.id} className="px-3 py-2 text-right text-muted-foreground">
                {q.deliveryDays !== null ? `${String(q.deliveryDays)} days` : '—'} ·{' '}
                {q.validUntil ? formatDate(q.validUntil) : '—'}
              </td>
            ))}
          </tr>
          {canOrder || canManage ? (
            <tr>
              <td />
              {quotations.map((q) => (
                <td key={q.id} className="px-3 py-2 text-right">
                  <span className="inline-flex flex-wrap justify-end gap-2">
                    {canOrder && q.status !== 'CANCELLED' ? (
                      <Button
                        size="sm"
                        onClick={() => {
                          onOrder(q);
                        }}
                        aria-label={`Order from ${q.vendor.name}`}
                      >
                        <ShoppingCart aria-hidden /> Order
                      </Button>
                    ) : null}
                    {canManage && q.status === 'ACTIVE' ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          onCancel(q);
                        }}
                        aria-label={`Cancel quotation ${q.quotationNumber}`}
                      >
                        Cancel
                      </Button>
                    ) : null}
                  </span>
                </td>
              ))}
            </tr>
          ) : null}
        </tbody>
      </table>
    </div>
  );
}

export function PurchaseRequestDetail({ requestId }: { requestId: string }) {
  const { context } = useWorkspace();
  const router = useRouter();
  const orgId = context.organization.id;
  const slug = context.organization.slug;
  const query = usePurchaseRequest(orgId, requestId);
  const request = query.data;
  const can = useCanFor(request?.project?.id ?? null);
  const canManageQuotes = can('procurement.quotation.manage');
  const quotations = useQuotations(orgId, requestId, Boolean(request));
  const withdraw = useWithdrawPurchaseRequest(orgId);
  const closeRequest = useClosePurchaseRequest(orgId);
  const cancelQuotation = useCancelQuotation(orgId);
  const refresh = useRefreshProcurement(orgId);
  const [dialog, setDialog] = useState<
    | { kind: 'quote' }
    | { kind: 'order'; quotation: QuotationDto | null }
    | { kind: 'close' }
    | { kind: 'withdraw' }
    | { kind: 'cancelQuote'; quotation: QuotationDto }
    | null
  >(null);
  const closeDialog = () => {
    setDialog(null);
  };

  if (query.isError && errorCode(query.error) === 'NOT_FOUND') {
    return (
      <div className="space-y-4">
        <BackToProcurement />
        <EmptyState
          icon={SearchX}
          title="Purchase request not found"
          description="It does not exist, or you do not have access to it."
        />
      </div>
    );
  }
  if (query.isError) {
    return (
      <div className="space-y-4">
        <BackToProcurement />
        <ErrorState
          message={errorText(query.error, 'Could not load the request.')}
          onRetry={() => void query.refetch()}
        />
      </div>
    );
  }
  if (!request) {
    return (
      <div className="space-y-4" aria-busy="true">
        <BackToProcurement />
        <Skeleton className="h-10 w-72" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  const approved = request.status === 'APPROVED';
  const pending = request.status === 'PENDING_APPROVAL';
  const mine = request.requestedBy.id === context.memberId;
  const canOrder = approved && can('procurement.po.create');
  const leftToOrder = request.lines.some((l) => quantityGreater(remainingToOrder(l), '0'));
  const canClose = approved && (can('procurement.po.create') || can('procurement.request.approve'));
  const quotes = quotations.data ?? [];

  const details: { label: string; value: ReactNode }[] = [
    { label: 'Deliver to', value: `${request.warehouse.code} · ${request.warehouse.name}` },
    { label: 'Project', value: request.project?.name ?? 'General stock' },
    { label: 'Needed by', value: request.neededBy ? formatDate(request.neededBy) : none },
    {
      label: 'Expected value',
      value: <span className="tabular">{formatMoney(request.estimatedAmount)}</span>,
    },
    {
      label: 'Requested by',
      value: `${request.requestedBy.name}, ${formatDate(request.createdAt, { withTime: true })}`,
    },
    ...(request.rejectionReason
      ? [{ label: 'Rejection reason', value: request.rejectionReason }]
      : []),
    ...(request.closedReason ? [{ label: 'Closed because', value: request.closedReason }] : []),
    { label: 'Notes', value: request.notes ?? none },
  ];

  const onStale = async (e: unknown, fallback: string) => {
    toast.error(isStaleWrite(e) ? STALE : errorText(e, fallback));
    if (isStaleWrite(e) || isInvalidState(e)) await refresh();
  };

  return (
    <div className="space-y-6">
      <BackToProcurement />
      <PageHeader
        title={`${request.requestNumber} · Purchase request`}
        actions={
          <>
            <StatusBadge
              status={request.status}
              label={PROCUREMENT_LABELS.requestStatus[request.status]}
            />
            {canClose ? (
              <Button
                variant="outline"
                onClick={() => {
                  setDialog({ kind: 'close' });
                }}
              >
                <Lock aria-hidden /> Close request
              </Button>
            ) : null}
            {canOrder && leftToOrder ? (
              <Button
                variant="outline"
                onClick={() => {
                  setDialog({ kind: 'order', quotation: null });
                }}
              >
                <ShoppingCart aria-hidden /> Order directly
              </Button>
            ) : null}
            {approved && canManageQuotes ? (
              <Button
                onClick={() => {
                  setDialog({ kind: 'quote' });
                }}
              >
                <Plus aria-hidden /> Record quotation
              </Button>
            ) : null}
          </>
        }
      />
      {request.approval ? (
        <ApprovalCard
          approval={request.approval}
          approveDescription="Purchasing can then collect quotations and raise orders."
          actions={
            pending && mine ? (
              <Button
                variant="outline"
                onClick={() => {
                  setDialog({ kind: 'withdraw' });
                }}
              >
                <Undo2 aria-hidden /> Withdraw
              </Button>
            ) : null
          }
        />
      ) : null}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <DetailCard title="Details">
          <DetailList items={details} />
        </DetailCard>
        <DataTable
          caption={`Items on ${request.requestNumber}`}
          columns={lineColumns}
          data={request.lines}
          getRowId={(l) => l.id}
          enableSorting={false}
          pagination={false}
        />
      </div>

      {approved || quotes.length > 0 ? (
        <section className="space-y-3" aria-labelledby="quotes-heading">
          <h2 id="quotes-heading" className="text-base font-semibold">
            Quotations
          </h2>
          {quotations.isError ? (
            <ErrorState
              message={errorText(quotations.error, 'Could not load quotations.')}
              onRetry={() => void quotations.refetch()}
            />
          ) : quotations.isPending ? (
            <Skeleton className="h-40 w-full" />
          ) : quotes.length === 0 ? (
            <div className="rounded-lg border bg-card">
              <EmptyState
                icon={FileText}
                title="No quotations yet"
                description="Record suppliers’ rates to compare them side by side, or order directly."
              />
            </div>
          ) : (
            <QuotationComparison
              request={request}
              quotations={quotes}
              canOrder={canOrder && leftToOrder}
              canManage={canManageQuotes}
              onOrder={(q) => {
                setDialog({ kind: 'order', quotation: q });
              }}
              onCancel={(q) => {
                setDialog({ kind: 'cancelQuote', quotation: q });
              }}
            />
          )}
        </section>
      ) : null}

      {request.orders.length > 0 ? (
        <section className="space-y-3" aria-labelledby="orders-heading">
          <h2 id="orders-heading" className="text-base font-semibold">
            Purchase orders
          </h2>
          <DataTable
            caption={`Purchase orders for ${request.requestNumber}`}
            columns={orderColumns}
            data={request.orders}
            getRowId={(r) => r.id}
            enableSorting={false}
            pagination={false}
            onRowClick={(r) => {
              router.push(workspaceHref(slug, `/procurement/orders/${r.id}`));
            }}
          />
        </section>
      ) : null}

      {dialog?.kind === 'quote' ? (
        <QuotationDialog request={request} open onClose={closeDialog} />
      ) : null}
      {dialog?.kind === 'order' ? (
        <PurchaseOrderDialog
          request={request}
          quotation={dialog.quotation}
          open
          onClose={closeDialog}
          onCreated={(order) => {
            router.push(workspaceHref(slug, `/procurement/orders/${order.id}`));
          }}
        />
      ) : null}
      {dialog?.kind === 'close' ? (
        <ReasonDialog
          open
          title={`Close ${request.requestNumber}?`}
          description="No more orders can be raised from it. Orders already raised are not affected."
          submitLabel="Close request"
          version={request.version}
          onClose={closeDialog}
          onSubmit={async (input) => {
            await closeRequest.mutateAsync({ id: request.id, input });
            toast.success(`${request.requestNumber} closed`);
          }}
        />
      ) : null}
      <ConfirmationDialog
        open={dialog?.kind === 'withdraw'}
        onOpenChange={(next) => {
          if (!next) closeDialog();
        }}
        title={`Withdraw ${request.requestNumber}?`}
        description="Nobody will be able to approve it any more."
        confirmLabel="Withdraw"
        onConfirm={async () => {
          try {
            await withdraw.mutateAsync({ id: request.id, input: { version: request.version } });
            toast.success(`${request.requestNumber} withdrawn`);
          } catch (e) {
            await onStale(e, 'Could not withdraw the request.');
            throw e;
          }
        }}
      />
      <ConfirmationDialog
        open={dialog?.kind === 'cancelQuote'}
        onOpenChange={(next) => {
          if (!next) closeDialog();
        }}
        title={
          dialog?.kind === 'cancelQuote'
            ? `Cancel quotation ${dialog.quotation.quotationNumber}?`
            : 'Cancel quotation?'
        }
        description="It stays in the comparison, marked as cancelled, and cannot be ordered from."
        confirmLabel="Cancel quotation"
        onConfirm={async () => {
          if (dialog?.kind !== 'cancelQuote') return;
          const q = dialog.quotation;
          try {
            await cancelQuotation.mutateAsync({ id: q.id, input: { version: q.version } });
            toast.success(`${q.quotationNumber} cancelled`);
          } catch (e) {
            await onStale(e, 'Could not cancel the quotation.');
            throw e;
          }
        }}
      />
    </div>
  );
}
