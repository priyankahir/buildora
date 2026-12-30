'use client';

import { ArrowLeft, SearchX, Undo2 } from 'lucide-react';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import {
  ADJUSTMENT_REASON_LABELS,
  STOCK_LABELS,
  type StockDocumentDetailDto,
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
import { useCan, useWorkspace } from '@/features/workspace/workspace-context';
import { formatDate, formatMoney } from '@/lib/format';
import { useRefreshStock, useStockDocument, useWithdrawAdjustment } from './api';
import { formatQuantity } from './format';

type Line = StockDocumentDetailDto['lines'][number];

const none = <span className="font-normal text-muted-foreground">—</span>;
const STALE = 'Someone else changed this movement meanwhile. The latest state is now shown.';

function BackLink({ slug }: { slug: string }) {
  return (
    <Link
      href={workspaceHref(slug, '/inventory')}
      className="inline-flex items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft aria-hidden className="size-4" /> Inventory
    </Link>
  );
}

function linesColumns(doc: StockDocumentDetailDto) {
  const h = dataTableColumns<Line>();
  return h.columns([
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
    ...(doc.type === 'ADJUSTMENT'
      ? [
          h.display({
            id: 'direction',
            header: 'Change',
            cell: ({ row }) => (row.original.direction === 'IN' ? 'Add' : 'Remove'),
          }),
        ]
      : []),
    h.display({
      id: 'quantity',
      header: 'Quantity',
      cell: ({ row }) => (
        <span className="tabular whitespace-nowrap">
          {formatQuantity(row.original.quantity, row.original.item.unit)}
        </span>
      ),
      meta: { align: 'right' },
    }),
    ...(doc.type === 'RECEIPT'
      ? [
          h.display({
            id: 'rejected',
            header: 'Rejected',
            cell: ({ row }) =>
              row.original.rejectedQuantity ? (
                <span className="tabular whitespace-nowrap">
                  {formatQuantity(row.original.rejectedQuantity, row.original.item.unit)}
                </span>
              ) : (
                none
              ),
            meta: { align: 'right' },
          }),
        ]
      : []),
    h.display({
      id: 'rate',
      header: 'Rate',
      cell: ({ row }) =>
        row.original.unitCost ? (
          <span className="tabular">{formatMoney(row.original.unitCost)}</span>
        ) : (
          none
        ),
      meta: { align: 'right' },
    }),
    h.display({
      id: 'value',
      header: 'Value',
      cell: ({ row }) =>
        row.original.value ? (
          <span className="tabular">{formatMoney(row.original.value)}</span>
        ) : (
          none
        ),
      meta: { align: 'right' },
    }),
  ]);
}

/** The adjustment's approval (approvals engine) plus Withdraw for its requester. */
function DecisionCard({ doc }: { doc: StockDocumentDetailDto }) {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const canAdjust = useCan('inventory.stock.adjust');
  const withdraw = useWithdrawAdjustment(orgId);
  const refresh = useRefreshStock(orgId);
  const [withdrawing, setWithdrawing] = useState(false);
  const approval = doc.approval;
  if (!approval) return null;
  const pending = doc.status === 'PENDING_APPROVAL';
  const mine = doc.requestedBy.id === context.memberId;

  return (
    <>
      <ApprovalCard
        approval={approval}
        approveDescription="Stock in this warehouse changes now; stock removed is valued at the store’s current average cost."
        onDecisionError={(e) =>
          errorCode(e) === 'INSUFFICIENT_STOCK' ? errorText(e, 'Not enough stock to remove.') : null
        }
        actions={
          pending && mine && canAdjust ? (
            <Button
              variant="outline"
              onClick={() => {
                setWithdrawing(true);
              }}
            >
              <Undo2 aria-hidden /> Withdraw
            </Button>
          ) : null
        }
      />
      <ConfirmationDialog
        open={withdrawing}
        onOpenChange={setWithdrawing}
        title={`Withdraw ${doc.documentNumber}?`}
        description="Nobody will be able to approve it any more. Stock does not change."
        confirmLabel="Withdraw"
        onConfirm={async () => {
          try {
            await withdraw.mutateAsync({ documentId: doc.id, input: { version: doc.version } });
            toast.success(`${doc.documentNumber} withdrawn`);
          } catch (e) {
            toast.error(
              isStaleWrite(e) ? STALE : errorText(e, 'Could not withdraw the adjustment.'),
            );
            if (isStaleWrite(e) || isInvalidState(e)) await refresh();
            throw e;
          }
        }}
      />
    </>
  );
}

export function StockDocumentDetail({ documentId }: { documentId: string }) {
  const { context } = useWorkspace();
  const slug = context.organization.slug;
  const canView = useCan('inventory.view');
  const query = useStockDocument(context.organization.id, documentId);

  if (!canView || (query.isError && errorCode(query.error) === 'NOT_FOUND')) {
    return (
      <div className="space-y-4">
        <BackLink slug={slug} />
        <EmptyState
          icon={SearchX}
          title="Movement not found"
          description="It does not exist, or you do not have access to inventory."
        />
      </div>
    );
  }
  if (query.isError) {
    return (
      <div className="space-y-4">
        <BackLink slug={slug} />
        <ErrorState
          message={errorText(query.error, 'Could not load the movement.')}
          onRetry={() => void query.refetch()}
        />
      </div>
    );
  }
  if (query.isPending) {
    return (
      <div className="space-y-4">
        <BackLink slug={slug} />
        <Skeleton className="h-10 w-72" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  const doc = query.data;
  const route =
    doc.type === 'TRANSFER'
      ? `${doc.warehouse.code} → ${doc.toWarehouse?.code ?? ''}`
      : doc.type === 'RETURN'
        ? `${doc.project?.name ?? ''} → ${doc.warehouse.code}`
        : doc.project
          ? `${doc.warehouse.code} → ${doc.project.name}`
          : doc.warehouse.code;
  const details: { label: string; value: ReactNode }[] = [
    { label: 'Movement', value: STOCK_LABELS.documentType[doc.type] },
    { label: 'Where', value: route },
    { label: 'Date', value: formatDate(doc.documentDate) },
    ...(doc.purchaseOrder
      ? [
          {
            label: 'Purchase order',
            value: (
              <Link
                href={workspaceHref(slug, `/procurement/orders/${doc.purchaseOrder.id}`)}
                className="font-medium text-primary hover:underline"
              >
                {doc.purchaseOrder.poNumber}
              </Link>
            ),
          },
          { label: 'Supplier', value: doc.purchaseOrder.vendor.name },
          { label: 'Delivery note', value: doc.deliveryNote ?? none },
        ]
      : []),
    ...(doc.reason ? [{ label: 'Reason', value: ADJUSTMENT_REASON_LABELS[doc.reason] }] : []),
    {
      label: doc.type === 'RECEIPT' ? 'Received by' : 'Recorded by',
      value: `${doc.requestedBy.name}, ${formatDate(doc.createdAt, { withTime: true })}`,
    },
    ...(doc.decidedBy && doc.type === 'ADJUSTMENT'
      ? [
          {
            label: doc.status === 'CANCELLED' ? 'Withdrawn' : 'Decided by',
            value: `${doc.decidedBy.name}, ${formatDate(doc.decidedAt, { withTime: true })}`,
          },
        ]
      : []),
    ...(doc.rejectionReason ? [{ label: 'Rejection reason', value: doc.rejectionReason }] : []),
    {
      label: 'Value',
      value: doc.totalValue ? <span className="tabular">{formatMoney(doc.totalValue)}</span> : none,
    },
    { label: 'Notes', value: doc.notes ?? none },
  ];

  return (
    <div className="space-y-6">
      <BackLink slug={slug} />
      <PageHeader
        title={`${doc.documentNumber} · ${STOCK_LABELS.documentType[doc.type]}`}
        actions={
          <StatusBadge status={doc.status} label={STOCK_LABELS.documentStatus[doc.status]} />
        }
      />
      {doc.type === 'ADJUSTMENT' ? <DecisionCard doc={doc} /> : null}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <DetailCard title="Details">
          <DetailList items={details} />
        </DetailCard>
        <DataTable
          caption={`Items on ${doc.documentNumber}`}
          columns={linesColumns(doc)}
          data={doc.lines}
          getRowId={(l) => l.id}
          enableSorting={false}
          pagination={false}
        />
      </div>
    </div>
  );
}
