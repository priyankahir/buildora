'use client';

import { Landmark, Plus, SearchX } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import {
  FINANCE_LABELS,
  PAYABLES_LABELS,
  VENDOR_PAYMENT_STATUSES,
  type VendorPaymentDto,
  type VendorPaymentStatus,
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
import { useVendorPayments } from './api';
import { VendorPaymentStatusBadge, day, moneyCell, none } from './common';
import { PrepareVendorPaymentDialog } from './payment-dialogs';

const MIN_QUERY = 2;

const c = dataTableColumns<VendorPaymentDto>();
const columns = c.columns([
  c.accessor('paymentNumber', {
    header: 'Payment',
    cell: (info) => (
      <span className="font-mono text-[13px] whitespace-nowrap">{info.getValue()}</span>
    ),
  }),
  c.display({ id: 'vendor', header: 'Vendor', cell: ({ row }) => row.original.vendor.name }),
  c.display({
    id: 'how',
    header: 'How',
    cell: ({ row }) => (
      <span className="flex flex-col">
        <span>{FINANCE_LABELS.paymentMode[row.original.mode]}</span>
        <span className="text-xs text-muted-foreground">from {row.original.paidFrom.name}</span>
      </span>
    ),
  }),
  c.accessor('paymentDate', {
    header: 'Paid on',
    cell: (info) => (info.getValue() ? day(info.getValue()) : none),
  }),
  c.accessor('amount', {
    header: 'Amount',
    cell: (info) => moneyCell(info.getValue()),
    meta: { align: 'right' },
  }),
  c.accessor('status', {
    header: 'Status',
    cell: (info) => <VendorPaymentStatusBadge status={info.getValue()} />,
  }),
]);

/** Payments to vendors: prepared, approved, paid (or reversed); newest first. */
export function VendorPaymentsList() {
  const { context } = useWorkspace();
  const router = useRouter();
  const canCreate = useCan('finance.vendor_payment.create');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<VendorPaymentStatus | undefined>();
  const [creating, setCreating] = useState(false);
  const appliedQ = q.length >= MIN_QUERY ? q : undefined;
  const list = useVendorPayments(context.organization.id, { q: appliedQ, status }, 50);
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.data) ?? [], [list.data]);
  const filtered = Boolean(appliedQ) || Boolean(status);
  const open = (id: string) => {
    router.push(workspaceHref(context.organization.slug, `/finance/vendor-payments/${id}`));
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Vendor payments"
        description="Money paid to suppliers and contractors against their bills. Each payment is approved before it is sent."
        actions={
          canCreate ? (
            <Button
              onClick={() => {
                setCreating(true);
              }}
            >
              <Plus aria-hidden /> Prepare payment
            </Button>
          ) : null
        }
      />
      <DataTable
        caption="Vendor payments, newest first"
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
                message: errorText(list.error, 'Could not load vendor payments.'),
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
                  }
                : undefined
            }
          >
            <SearchInput
              value={q}
              onChange={setQ}
              placeholder="Payment number"
              aria-label="Search vendor payments"
              className="sm:w-64"
            />
            <FilterSelect
              label="Status"
              value={status}
              allLabel="Any status"
              options={VENDOR_PAYMENT_STATUSES.map((s) => ({
                value: s,
                label: PAYABLES_LABELS.paymentStatus[s],
              }))}
              onChange={(v) => {
                setStatus(v as VendorPaymentStatus | undefined);
              }}
            />
          </DataTableToolbar>
        }
        emptyState={
          filtered ? (
            <EmptyState
              icon={SearchX}
              title="No payments match"
              description="Try a different filter."
            />
          ) : (
            <EmptyState
              icon={Landmark}
              title="No vendor payments yet"
              description="Prepare a payment against a vendor’s unpaid bills; it is approved before the money goes."
            />
          )
        }
        footer={
          rows.length > 0 ? (
            <DataTableLoadMore
              hasMore={Boolean(list.hasNextPage)}
              onLoadMore={() => void list.fetchNextPage()}
              isLoading={list.isFetchingNextPage}
              summary={`Showing ${countOf(rows.length, 'payment')}`}
            />
          ) : undefined
        }
      />
      {creating ? (
        <PrepareVendorPaymentDialog
          open
          onClose={() => {
            setCreating(false);
          }}
          onCreated={(payment) => {
            open(payment.id);
          }}
        />
      ) : null}
    </div>
  );
}
