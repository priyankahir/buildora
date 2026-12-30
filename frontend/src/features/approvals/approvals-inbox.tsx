'use client';

import { Inbox, SendHorizontal } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { APPROVAL_LABELS, type ApprovalListScope, type ApprovalRequestDto } from '@buildora/shared';
import { workspaceHref } from '@/components/layout/navigation';
import { DataTable, dataTableColumns } from '@/components/shared/data-table/data-table';
import { DataTableLoadMore } from '@/components/shared/data-table/data-table-pagination';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { StatusBadge } from '@/components/shared/status-badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { errorText } from '@/features/customers/errors';
import { useCan, useWorkspace } from '@/features/workspace/workspace-context';
import { formatDate, formatMoney } from '@/lib/format';
import { useApprovals } from './api';
import { approvalHref } from './links';

const h = dataTableColumns<ApprovalRequestDto>();
const muted = <span className="text-muted-foreground">—</span>;

function RequestedOn({ iso }: { iso: string }) {
  const { context } = useWorkspace();
  return (
    <span className="whitespace-nowrap">
      {formatDate(iso, { timeZone: context.settings.timeZone })}
    </span>
  );
}

const columns = h.columns([
  h.accessor('entityLabel', {
    header: 'Document',
    cell: (info) => <span className="font-mono text-xs whitespace-nowrap">{info.getValue()}</span>,
  }),
  h.display({
    id: 'type',
    header: 'Type',
    cell: ({ row }) => APPROVAL_LABELS.entityType[row.original.entityType],
  }),
  h.display({
    id: 'project',
    header: 'Project',
    cell: ({ row }) => row.original.project?.name ?? muted,
    meta: { headerClassName: 'hidden lg:table-cell', cellClassName: 'hidden lg:table-cell' },
  }),
  h.display({
    id: 'step',
    header: 'Waiting for',
    cell: ({ row }) => {
      const r = row.original;
      const step = r.steps.find((s) => s.stepNo === r.currentStep);
      if (!step) return muted;
      return (
        <span>
          {step.approverLabel}
          {r.steps.length > 1 ? (
            <span className="text-muted-foreground">
              {' '}
              · step {step.stepNo} of {r.steps.length}
            </span>
          ) : null}
        </span>
      );
    },
  }),
  h.display({
    id: 'requestedBy',
    header: 'Requested by',
    cell: ({ row }) => row.original.requestedBy.name,
    meta: { headerClassName: 'hidden md:table-cell', cellClassName: 'hidden md:table-cell' },
  }),
  h.display({
    id: 'createdAt',
    header: 'Requested on',
    cell: ({ row }) => <RequestedOn iso={row.original.createdAt} />,
    meta: { headerClassName: 'hidden md:table-cell', cellClassName: 'hidden md:table-cell' },
  }),
  h.display({
    id: 'status',
    header: 'Status',
    cell: ({ row }) => (
      <StatusBadge
        status={row.original.status}
        label={APPROVAL_LABELS.requestStatus[row.original.status]}
      />
    ),
  }),
  h.display({
    id: 'amount',
    header: 'Amount',
    cell: ({ row }) => <span className="tabular">{formatMoney(row.original.amount)}</span>,
    meta: { align: 'right' },
  }),
]);

const EMPTY: Record<ApprovalListScope, { title: string; description: string }> = {
  mine: {
    title: 'Nothing waits for you',
    description: 'Requests appear here when it is your turn to approve them.',
  },
  requested: {
    title: 'You have not sent anything for approval',
    description: 'Stock adjustments and, soon, purchase requests and orders you send appear here.',
  },
  all: {
    title: 'No approval requests yet',
    description: 'Every request in the organization appears here.',
  },
};

function RequestList({ scope }: { scope: ApprovalListScope }) {
  const { context } = useWorkspace();
  const router = useRouter();
  const list = useApprovals(context.organization.id, scope, 50);
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.data) ?? [], [list.data]);
  const caption =
    scope === 'mine'
      ? 'Requests waiting for you, newest first'
      : scope === 'requested'
        ? 'Requests you sent, newest first'
        : 'All approval requests, newest first';
  return (
    <DataTable
      caption={caption}
      columns={columns}
      data={rows}
      getRowId={(r) => r.id}
      enableSorting={false}
      pagination={false}
      isLoading={list.isPending}
      onRowClick={(r) => {
        router.push(workspaceHref(context.organization.slug, approvalHref(r)));
      }}
      error={
        list.isError
          ? {
              message: errorText(list.error, 'Could not load approvals.'),
              onRetry: () => void list.refetch(),
            }
          : null
      }
      emptyState={
        <EmptyState
          icon={scope === 'requested' ? SendHorizontal : Inbox}
          title={EMPTY[scope].title}
          description={EMPTY[scope].description}
        />
      }
      footer={
        rows.length > 0 ? (
          <DataTableLoadMore
            hasMore={Boolean(list.hasNextPage)}
            onLoadMore={() => void list.fetchNextPage()}
            isLoading={list.isFetchingNextPage}
            summary={`Showing ${String(rows.length)} ${rows.length === 1 ? 'request' : 'requests'}`}
          />
        ) : undefined
      }
    />
  );
}

/** Approvals: what waits for me, what I sent, and (settings managers) everything. */
export function ApprovalsInbox() {
  const canSeeAll = useCan('org.settings.manage');
  const [tab, setTab] = useState<ApprovalListScope>('mine');
  return (
    <div className="space-y-6">
      <PageHeader
        title="Approvals"
        description="Open a request to see its steps and approve or reject it. Who approves what is set in Settings → Approval rules."
      />
      <Tabs
        value={tab}
        onValueChange={(value) => {
          setTab(value as ApprovalListScope);
        }}
      >
        <TabsList aria-label="Approval lists">
          <TabsTrigger value="mine">Waiting for me</TabsTrigger>
          <TabsTrigger value="requested">Requested by me</TabsTrigger>
          {canSeeAll ? <TabsTrigger value="all">All</TabsTrigger> : null}
        </TabsList>
        <TabsContent value="mine" className="min-h-96">
          <RequestList scope="mine" />
        </TabsContent>
        <TabsContent value="requested" className="min-h-96">
          <RequestList scope="requested" />
        </TabsContent>
        {canSeeAll ? (
          <TabsContent value="all" className="min-h-96">
            <RequestList scope="all" />
          </TabsContent>
        ) : null}
      </Tabs>
    </div>
  );
}
