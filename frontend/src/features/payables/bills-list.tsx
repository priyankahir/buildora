'use client';

import { Plus, ReceiptText, SearchX } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import {
  BILL_STATUSES,
  PAYABLES_LABELS,
  type BillStatus,
  type VendorBillDto,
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
import { useBills } from './api';
import { DirectBillDialog } from './bill-dialogs';
import { BillStatusBadge, day, moneyCell, none } from './common';

const MIN_QUERY = 2;
type StatusFilter = BillStatus | 'PAYABLE';

const c = dataTableColumns<VendorBillDto>();
const columns = c.columns([
  c.accessor('billNumber', {
    header: 'Bill',
    cell: (info) => (
      <span className="flex flex-col">
        <span className="font-mono text-[13px] whitespace-nowrap">{info.getValue()}</span>
        <span className="text-xs text-muted-foreground">
          Invoice {info.row.original.supplierInvoiceNumber}
        </span>
      </span>
    ),
  }),
  c.display({
    id: 'vendor',
    header: 'Vendor',
    cell: ({ row }) => (
      <span className="flex flex-col">
        <span>{row.original.vendor.name}</span>
        <span className="text-xs text-muted-foreground">
          {row.original.purchaseOrder
            ? `Against ${row.original.purchaseOrder.poNumber}`
            : 'No purchase order'}
        </span>
      </span>
    ),
  }),
  c.accessor('invoiceDate', { header: 'Invoice date', cell: (info) => day(info.getValue()) }),
  c.accessor('dueDate', {
    header: 'Due',
    cell: (info) => (info.getValue() ? day(info.getValue()) : none),
  }),
  c.accessor('total', {
    header: 'Total',
    cell: (info) => moneyCell(info.getValue()),
    meta: { align: 'right' },
  }),
  c.accessor('outstandingAmount', {
    header: 'To pay',
    cell: (info) => (Number(info.getValue()) > 0 ? moneyCell(info.getValue()) : none),
    meta: { align: 'right' },
  }),
  c.accessor('status', {
    header: 'Status',
    cell: (info) => <BillStatusBadge status={info.getValue()} />,
  }),
]);

const statusOptions = [
  { value: 'PAYABLE', label: 'Payable (anything left to pay)' },
  ...BILL_STATUSES.map((s) => ({ value: s, label: PAYABLES_LABELS.billStatus[s] })),
];

/** Vendor bills: matched to purchase orders or recorded directly; newest first. */
export function BillsList() {
  const { context } = useWorkspace();
  const router = useRouter();
  const canCreate = useCan('finance.bill.create');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<StatusFilter | undefined>();
  const [creating, setCreating] = useState(false);
  const appliedQ = q.length >= MIN_QUERY ? q : undefined;
  const list = useBills(context.organization.id, { q: appliedQ, status }, 50);
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.data) ?? [], [list.data]);
  const filtered = Boolean(appliedQ) || Boolean(status);
  const open = (id: string) => {
    router.push(workspaceHref(context.organization.slug, `/finance/bills/${id}`));
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Vendor bills"
        description="Supplier invoices: matched to what was ordered and received, or recorded without an order."
        actions={
          canCreate ? (
            <Button
              onClick={() => {
                setCreating(true);
              }}
            >
              <Plus aria-hidden /> Bill without an order
            </Button>
          ) : null
        }
      />
      <DataTable
        caption="Vendor bills, newest first"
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
                message: errorText(list.error, 'Could not load bills.'),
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
              placeholder="Bill or invoice number"
              aria-label="Search bills"
              className="sm:w-64"
            />
            <FilterSelect
              label="Status"
              value={status}
              allLabel="Any status"
              options={statusOptions}
              onChange={(v) => {
                setStatus(v as StatusFilter | undefined);
              }}
            />
          </DataTableToolbar>
        }
        emptyState={
          filtered ? (
            <EmptyState
              icon={SearchX}
              title="No bills match"
              description="Try a different filter."
            />
          ) : (
            <EmptyState
              icon={ReceiptText}
              title="No vendor bills yet"
              description="Bills for goods are recorded from a purchase order once goods are received. Services and other costs can be billed without an order."
            />
          )
        }
        footer={
          rows.length > 0 ? (
            <DataTableLoadMore
              hasMore={Boolean(list.hasNextPage)}
              onLoadMore={() => void list.fetchNextPage()}
              isLoading={list.isFetchingNextPage}
              summary={`Showing ${countOf(rows.length, 'bill')}`}
            />
          ) : undefined
        }
      />
      {creating ? (
        <DirectBillDialog
          open
          onClose={() => {
            setCreating(false);
          }}
          onCreated={(bill) => {
            open(bill.id);
          }}
        />
      ) : null}
    </div>
  );
}
