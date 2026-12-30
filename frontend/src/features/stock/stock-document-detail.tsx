'use client';

import { ArrowLeft, Check, Clock, SearchX, ShieldX, Undo2 } from 'lucide-react';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import {
  ADJUSTMENT_REASON_LABELS,
  STOCK_LABELS,
  stockDecisionSchema,
  type StockDocumentDetailDto,
} from '@buildora/shared';
import { workspaceHref } from '@/components/layout/navigation';
import { ConfirmationDialog } from '@/components/shared/confirmation-dialog';
import { DataTable, dataTableColumns } from '@/components/shared/data-table/data-table';
import { DetailList } from '@/components/shared/details-drawer';
import { FormDialog } from '@/components/shared/form/form-dialog';
import { TextareaField } from '@/components/shared/form/form-fields';
import { applyServerFieldErrors, useYupForm } from '@/components/shared/form/use-yup-form';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState, ErrorState } from '@/components/shared/states';
import { StatusBadge } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { DetailCard } from '@/features/customers/detail-card';
import { errorCode, errorText, isInvalidState, isStaleWrite } from '@/features/customers/errors';
import { useCan, useWorkspace } from '@/features/workspace/workspace-context';
import { ApiError } from '@/lib/api-client';
import { formatDate, formatMoney } from '@/lib/format';
import {
  useDecideAdjustment,
  useRefreshStock,
  useStockDocument,
  useWithdrawAdjustment,
} from './api';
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

function RejectDialog({
  open,
  doc,
  onClose,
}: {
  open: boolean;
  doc: StockDocumentDetailDto;
  onClose: () => void;
}) {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const decide = useDecideAdjustment(orgId);
  const refresh = useRefreshStock(orgId);
  const [formError, setFormError] = useState<string | null>(null);
  const form = useYupForm(stockDecisionSchema, {
    values: { decision: 'REJECT', reason: '', version: doc.version },
    resetOptions: { keepDirtyValues: true },
  });
  const close = () => {
    onClose();
    setFormError(null);
    form.reset();
  };
  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title={`Reject ${doc.documentNumber}`}
      description="Stock stays as it is. Say why, so the adjustment can be corrected."
      submitLabel="Reject"
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit(async (values) => {
        setFormError(null);
        try {
          await decide.mutateAsync({ documentId: doc.id, input: values });
          toast.success(`${doc.documentNumber} rejected`);
          close();
        } catch (e) {
          if (isStaleWrite(e) || isInvalidState(e)) {
            setFormError(isStaleWrite(e) ? STALE : errorText(e, 'Could not reject.'));
            await refresh();
          } else if (e instanceof ApiError && e.details.length > 0) {
            const rest = applyServerFieldErrors(form, e.details);
            if (rest.length > 0) setFormError(rest.join(' '));
          } else {
            setFormError(errorText(e, 'Could not reject the adjustment.'));
          }
        }
      })}
    >
      <TextareaField
        control={form.control}
        name="reason"
        label="Reason"
        required
        hint="e.g. Recount the bags in bay 3 first"
      />
    </FormDialog>
  );
}

/** Approve, reject or withdraw a waiting adjustment; who may do what is explained. */
function DecisionCard({ doc }: { doc: StockDocumentDetailDto }) {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const canApprove = useCan('inventory.adjust.approve');
  const canAdjust = useCan('inventory.stock.adjust');
  const decide = useDecideAdjustment(orgId);
  const withdraw = useWithdrawAdjustment(orgId);
  const refresh = useRefreshStock(orgId);
  const [approving, setApproving] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  const mine = doc.requestedBy.id === context.memberId;

  const fail = async (e: unknown, fallback: string) => {
    toast.error(
      isStaleWrite(e)
        ? STALE
        : errorCode(e) === 'INSUFFICIENT_STOCK'
          ? errorText(e, 'Not enough stock to remove.')
          : errorText(e, fallback),
    );
    if (isStaleWrite(e) || isInvalidState(e)) await refresh();
    throw e;
  };

  return (
    <div className="rounded-xl border border-warning/50 bg-warning-soft p-4">
      <p className="flex items-center gap-2 font-medium text-warning-text">
        <Clock aria-hidden className="size-4" /> Waiting for approval
      </p>
      <p className="mt-1 text-[13px] text-muted-foreground">
        {mine
          ? 'You requested this adjustment, so someone else must approve or reject it.'
          : canApprove
            ? 'Approving changes the stock now; stock removed is valued at the store’s current average cost.'
            : 'Someone with the “Approve stock adjustments” permission must decide.'}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {canApprove && !mine ? (
          <>
            <Button
              onClick={() => {
                setApproving(true);
              }}
            >
              <Check aria-hidden /> Approve
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                setRejecting(true);
              }}
            >
              <ShieldX aria-hidden /> Reject
            </Button>
          </>
        ) : null}
        {mine && canAdjust ? (
          <Button
            variant="outline"
            onClick={() => {
              setWithdrawing(true);
            }}
          >
            <Undo2 aria-hidden /> Withdraw
          </Button>
        ) : null}
      </div>
      <ConfirmationDialog
        open={approving}
        onOpenChange={setApproving}
        title={`Approve ${doc.documentNumber}?`}
        description="Stock in this warehouse changes now. This cannot be undone; a mistake is corrected with another adjustment."
        confirmLabel="Approve"
        onConfirm={async () => {
          try {
            await decide.mutateAsync({
              documentId: doc.id,
              input: { decision: 'APPROVE', version: doc.version },
            });
            toast.success(`${doc.documentNumber} approved`);
          } catch (e) {
            await fail(e, 'Could not approve the adjustment.');
          }
        }}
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
            await fail(e, 'Could not withdraw the adjustment.');
          }
        }}
      />
      <RejectDialog
        open={rejecting}
        doc={doc}
        onClose={() => {
          setRejecting(false);
        }}
      />
    </div>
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
    ...(doc.reason ? [{ label: 'Reason', value: ADJUSTMENT_REASON_LABELS[doc.reason] }] : []),
    {
      label: 'Recorded by',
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
      {doc.status === 'PENDING_APPROVAL' ? <DecisionCard doc={doc} /> : null}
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
