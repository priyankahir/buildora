'use client';

import { Plus, ReceiptIndianRupee, SearchX } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import {
  EXPENSE_CLAIM_STATUSES,
  PAYABLES_LABELS,
  type ExpenseClaimDto,
  type ExpenseClaimStatus,
} from '@buildora/shared';
import { workspaceHref } from '@/components/layout/navigation';
import { DataTable, dataTableColumns } from '@/components/shared/data-table/data-table';
import { DataTableLoadMore } from '@/components/shared/data-table/data-table-pagination';
import { DataTableToolbar } from '@/components/shared/data-table/data-table-toolbar';
import { PageHeader } from '@/components/shared/page-header';
import { SearchInput } from '@/components/shared/search-input';
import { EmptyState } from '@/components/shared/states';
import { Button } from '@/components/ui/button';
import { errorText } from '@/features/customers/errors';
import { countOf } from '@/features/stock/format';
import { FilterSelect } from '@/features/stock/inventory-home';
import { useCan, useWorkspace } from '@/features/workspace/workspace-context';
import { formatDate } from '@/lib/format';
import { useClaims } from './api';
import { SubmitClaimDialog } from './claim-dialogs';
import { ClaimStatusBadge, moneyCell } from './common';

const MIN_QUERY = 2;

const c = dataTableColumns<ExpenseClaimDto>();
const columns = c.columns([
  c.accessor('claimNumber', {
    header: 'Claim',
    cell: (info) => (
      <span className="font-mono text-[13px] whitespace-nowrap">{info.getValue()}</span>
    ),
  }),
  c.accessor('title', {
    header: 'Title',
    cell: (info) => (
      <span className="flex flex-col">
        <span>{info.getValue()}</span>
        <span className="text-xs text-muted-foreground">
          {info.row.original.project?.name ?? 'Office'}
        </span>
      </span>
    ),
  }),
  c.display({
    id: 'claimant',
    header: 'Claimed by',
    cell: ({ row }) => row.original.claimant.name,
  }),
  c.accessor('createdAt', { header: 'Submitted', cell: (info) => formatDate(info.getValue()) }),
  c.accessor('total', {
    header: 'Amount',
    cell: (info) => moneyCell(info.getValue()),
    meta: { align: 'right' },
  }),
  c.accessor('status', {
    header: 'Status',
    cell: (info) => <ClaimStatusBadge status={info.getValue()} />,
  }),
]);

/** Expense claims: your own, or everyone's for finance; newest first. */
export function ClaimsList({ startCreating = false }: { startCreating?: boolean }) {
  const { context } = useWorkspace();
  const router = useRouter();
  const canCreate = useCan('finance.expense.create');
  const canView = useCan('finance.expense.view');
  const canApprove = useCan('finance.expense.approve');
  const canReimburse = useCan('finance.expense.reimburse');
  const seesAll = canView || canApprove || canReimburse;
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<ExpenseClaimStatus | undefined>();
  const [mine, setMine] = useState(false);
  const [creating, setCreating] = useState(startCreating && canCreate);
  const appliedQ = q.length >= MIN_QUERY ? q : undefined;
  const list = useClaims(context.organization.id, { q: appliedQ, status, mine }, 50);
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.data) ?? [], [list.data]);
  const filtered = Boolean(appliedQ) || Boolean(status) || mine;
  const open = (id: string) => {
    router.push(workspaceHref(context.organization.slug, `/finance/expenses/${id}`));
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Expense claims"
        description={
          seesAll
            ? 'Money staff spent for work and want back. Approved claims are reimbursed from a bank or cash account.'
            : 'Money you spent for work and want back. Submit a claim with the receipts; it is approved, then repaid.'
        }
        actions={
          canCreate ? (
            <Button
              onClick={() => {
                setCreating(true);
              }}
            >
              <Plus aria-hidden /> New claim
            </Button>
          ) : null
        }
      />
      <DataTable
        caption="Expense claims, newest first"
        columns={columns}
        data={rows}
        getRowId={(r) => r.id}
        enableSorting={false}
        pagination={false}
        isLoading={list.isPending || list.isPlaceholderData}
        onRowClick={(r) => {
          open(r.id);
        }}
        error={
          list.isError
            ? {
                message: errorText(list.error, 'Could not load expense claims.'),
                onRetry: () => void list.refetch(),
              }
            : null
        }
        toolbar={
          <DataTableToolbar
            onReset={
              filtered
                ? () => {
                    setQ('');
                    setStatus(undefined);
                    setMine(false);
                  }
                : undefined
            }
          >
            <SearchInput
              value={q}
              onChange={setQ}
              placeholder="Claim number or title"
              aria-label="Search expense claims"
              className="sm:w-60"
            />
            <FilterSelect
              label="Status"
              value={status}
              allLabel="Any status"
              options={EXPENSE_CLAIM_STATUSES.map((s) => ({
                value: s,
                label: PAYABLES_LABELS.claimStatus[s],
              }))}
              onChange={(v) => {
                setStatus(v as ExpenseClaimStatus | undefined);
              }}
            />
            {seesAll ? (
              <FilterSelect
                label="Whose"
                value={mine ? 'MINE' : undefined}
                allLabel="Everyone’s"
                options={[{ value: 'MINE', label: 'Mine only' }]}
                onChange={(v) => {
                  setMine(v === 'MINE');
                }}
              />
            ) : null}
          </DataTableToolbar>
        }
        emptyState={
          filtered ? (
            <EmptyState
              icon={SearchX}
              title="No claims match"
              description="Try a different filter."
            />
          ) : (
            <EmptyState
              icon={ReceiptIndianRupee}
              title="No expense claims yet"
              description="Claims for travel, site expenses and other spending show up here."
            />
          )
        }
        footer={
          rows.length > 0 ? (
            <DataTableLoadMore
              hasMore={Boolean(list.hasNextPage)}
              onLoadMore={() => void list.fetchNextPage()}
              isLoading={list.isFetchingNextPage}
              summary={`Showing ${countOf(rows.length, 'claim')}`}
            />
          ) : undefined
        }
      />
      {creating ? (
        <SubmitClaimDialog
          open
          onClose={() => {
            setCreating(false);
          }}
          onCreated={(claim) => {
            open(claim.id);
          }}
        />
      ) : null}
    </div>
  );
}
