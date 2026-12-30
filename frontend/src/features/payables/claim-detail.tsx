'use client';

import { Banknote, Undo2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import {
  FINANCE_LABELS,
  PAYABLES_LABELS,
  type ExpenseClaimDetailDto,
  type ExpenseClaimLineDto,
} from '@buildora/shared';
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
import { useCan, useWorkspace } from '@/features/workspace/workspace-context';
import { formatDate, formatMoney } from '@/lib/format';
import { useClaim, useClaimAction } from './api';
import { ReimburseDialog } from './claim-dialogs';
import { ClaimStatusBadge, JournalLink, day, moneyCell, none } from './common';

const BACK = { path: '/finance/expenses', label: 'Expense claims' };

const l = dataTableColumns<ExpenseClaimLineDto>();
const lineColumns = l.columns([
  l.accessor('expenseDate', { header: 'Date', cell: (info) => day(info.getValue()) }),
  l.accessor('category', {
    header: 'Category',
    cell: (info) => PAYABLES_LABELS.expenseCategory[info.getValue()],
  }),
  l.accessor('description', { header: 'What for' }),
  l.accessor('amount', {
    header: 'Amount',
    cell: (info) => moneyCell(info.getValue()),
    meta: { align: 'right' },
  }),
]);

/** One expense claim: expenses, receipts, approval and the reimbursement. */
export function ClaimDetail({ claimId }: { claimId: string }) {
  const { context } = useWorkspace();
  const claim = useClaim(context.organization.id, claimId);
  if (!claim.data) return <RecordState query={claim} noun="Expense claim" back={BACK} />;
  return <Loaded claim={claim.data} onStale={() => void claim.refetch()} />;
}

function Loaded({ claim: c, onStale }: { claim: ExpenseClaimDetailDto; onStale: () => void }) {
  const { context } = useWorkspace();
  const canReimburse = useCan('finance.expense.reimburse');
  const action = useClaimAction(context.organization.id);
  const [dialog, setDialog] = useState<'withdraw' | 'reimburse' | null>(null);
  const close = () => {
    setDialog(null);
  };
  const mine = c.claimant.id === context.memberId;
  const pending = c.status === 'PENDING_APPROVAL';
  const r = c.reimbursement;

  const details: { label: string; value: ReactNode }[] = [
    { label: 'Claimed by', value: c.claimant.name },
    { label: 'Project', value: c.project?.name ?? 'Office' },
    { label: 'Submitted', value: formatDate(c.createdAt, { withTime: true }) },
    {
      label: 'Total',
      value: <span className="tabular font-semibold">{formatMoney(c.total)}</span>,
    },
    ...(c.rejectionReason ? [{ label: 'Rejection reason', value: c.rejectionReason }] : []),
    { label: 'Expense entry', value: <JournalLink journal={c.journal} /> },
    { label: 'Notes', value: c.notes ?? none },
  ];
  const repaid: { label: string; value: ReactNode }[] = r
    ? [
        { label: 'Paid on', value: day(r.paymentDate) },
        { label: 'Paid by', value: FINANCE_LABELS.paymentMode[r.mode] },
        { label: 'Paid from', value: `${r.paidFrom.code} · ${r.paidFrom.name}` },
        { label: 'Reference', value: r.referenceNumber ?? none },
        { label: 'Recorded by', value: r.paidBy.name },
        { label: 'Payment entry', value: <JournalLink journal={r.journal} /> },
      ]
    : [];

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <BackLink path={BACK.path} label={BACK.label} />
        <PageHeader
          title={`${c.claimNumber} · ${c.title}`}
          actions={
            <>
              <ClaimStatusBadge status={c.status} />
              {c.status === 'APPROVED' && canReimburse && !mine ? (
                <Button
                  onClick={() => {
                    setDialog('reimburse');
                  }}
                >
                  <Banknote aria-hidden /> Reimburse
                </Button>
              ) : null}
            </>
          }
        />
      </div>
      {c.approval ? (
        <ApprovalCard
          approval={c.approval}
          approveDescription="The expense is then booked and the claim can be reimbursed."
          actions={
            pending && mine ? (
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
        {r ? (
          <DetailCard title="Reimbursement">
            <DetailList items={repaid} />
          </DetailCard>
        ) : null}
      </div>
      <DataTable
        caption={`Expenses on ${c.claimNumber}`}
        columns={lineColumns}
        data={c.lines}
        getRowId={(x) => x.id}
        enableSorting={false}
        pagination={false}
      />
      <AttachmentList
        title="Receipts"
        description={
          mine && pending
            ? 'Add a photo or PDF of each bill or receipt. They can be added until the claim is decided.'
            : 'Bills and receipts attached by the claimant.'
        }
        category="EXPENSE_RECEIPT"
        entityId={c.id}
        canView
        canManage={mine && pending}
        emptyText="No receipts attached."
      />

      {dialog === 'reimburse' ? <ReimburseDialog claim={c} open onClose={close} /> : null}
      <ConfirmationDialog
        open={dialog === 'withdraw'}
        onOpenChange={(next) => {
          if (!next) close();
        }}
        title={`Withdraw ${c.claimNumber}?`}
        description="Nobody will be able to approve it any more. Submit a new claim if it is still needed."
        confirmLabel="Withdraw"
        onConfirm={async () => {
          try {
            await action.mutateAsync({ id: c.id, kind: 'withdraw', input: { version: c.version } });
            toast.success(`${c.claimNumber} withdrawn`);
          } catch (e) {
            toast.error(financeErrorText(e, 'Could not withdraw the claim.'));
            if (needsRefresh(e)) onStale();
            throw e;
          }
        }}
      />
    </div>
  );
}
