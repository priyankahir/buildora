'use client';

import { BookOpenText, Plus, SearchX } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import {
  FINANCE_LABELS,
  JOURNAL_STATUSES,
  type JournalEntryDto,
  type JournalStatus,
} from '@buildora/shared';
import { workspaceHref } from '@/components/layout/navigation';
import { DataTable, dataTableColumns } from '@/components/shared/data-table/data-table';
import { DataTablePagination } from '@/components/shared/data-table/data-table-pagination';
import { DataTableToolbar } from '@/components/shared/data-table/data-table-toolbar';
import { FilterDropdown } from '@/components/shared/filter-dropdown';
import { PageHeader } from '@/components/shared/page-header';
import { SearchInput } from '@/components/shared/search-input';
import { EmptyState } from '@/components/shared/states';
import { Button } from '@/components/ui/button';
import { useCan, useWorkspace } from '@/features/workspace/workspace-context';
import { formatDate, formatMoney } from '@/lib/format';
import { useJournals, type JournalFilters } from './api';
import { JournalStatusBadge } from './badges';
import { errorText } from './errors';
import { JournalFormDialog } from './journal-form-dialog';
import { useCursorPager } from './pager';

const day = (d: string | null) => formatDate(d ? `${d}T00:00:00Z` : null, { timeZone: 'UTC' });

function NumberCell({ entry }: { entry: JournalEntryDto }) {
  const { context } = useWorkspace();
  return (
    <Link
      href={workspaceHref(context.organization.slug, `/finance/journals/${entry.id}`)}
      onClick={(e) => {
        e.stopPropagation();
      }}
      className="font-mono text-xs font-medium whitespace-nowrap hover:text-primary hover:underline focus-visible:underline focus-visible:outline-none"
    >
      {entry.entryNumber ?? 'Draft'}
    </Link>
  );
}

const helper = dataTableColumns<JournalEntryDto>();
const columns = helper.columns([
  helper.accessor('entryNumber', {
    header: 'Entry',
    cell: (info) => <NumberCell entry={info.row.original} />,
  }),
  helper.accessor('entryDate', {
    header: 'Date',
    cell: (info) => <span className="whitespace-nowrap">{day(info.getValue())}</span>,
  }),
  helper.accessor('narration', {
    header: 'Narration',
    cell: (info) => (
      <span className="min-w-48">
        <span className="block">{info.getValue()}</span>
        <span className="block text-xs text-muted-foreground">
          {FINANCE_LABELS.journalSource[info.row.original.sourceType]}
        </span>
      </span>
    ),
  }),
  helper.accessor('totalDebit', {
    header: 'Amount',
    cell: (info) => (
      <span className="whitespace-nowrap tabular-nums">{formatMoney(info.getValue())}</span>
    ),
    meta: { headerClassName: 'text-right', cellClassName: 'text-right' },
  }),
  helper.accessor('status', {
    header: 'Status',
    cell: (info) => <JournalStatusBadge status={info.getValue()} />,
  }),
]);

const statusOptions = JOURNAL_STATUSES.map((s) => ({
  value: s,
  label: FINANCE_LABELS.journalStatus[s],
}));
const EMPTY: JournalEntryDto[] = [];
const MIN_QUERY = 2;

/** The journal: every ledger entry, automatic and manual, newest first. */
export function JournalsList() {
  const { context } = useWorkspace();
  const router = useRouter();
  const slug = context.organization.slug;
  const orgId = context.organization.id;
  const canView = useCan('finance.journal.view');
  const canCreate = useCan('finance.journal.create');
  const [creating, setCreating] = useState(false);

  const [q, setQ] = useState('');
  const [status, setStatus] = useState<JournalStatus[]>([]);
  const [pageSize, setPageSize] = useState(25);
  const appliedQ = q.length >= MIN_QUERY ? q : undefined;
  const filters = useMemo<JournalFilters>(() => ({ q: appliedQ, status }), [appliedQ, status]);
  const journals = useJournals(orgId, filters, pageSize, canView);
  const pager = useCursorPager(journals, EMPTY);
  const filtered = Boolean(appliedQ) || status.length > 0;
  const resetFilters = () => {
    setQ('');
    setStatus([]);
    pager.reset();
  };

  if (!canView) {
    return (
      <EmptyState
        icon={BookOpenText}
        title="No access to the journal"
        description="Ask an administrator for the “View journal entries and ledgers” permission."
      />
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Journal"
        description="Every entry in the books. Demands and payments post automatically; corrections are made with manual entries or reversals."
        actions={
          canCreate ? (
            <Button
              onClick={() => {
                setCreating(true);
              }}
            >
              <Plus aria-hidden /> New entry
            </Button>
          ) : null
        }
      />
      <DataTable
        caption="Journal entries, newest first"
        columns={columns}
        data={pager.rows}
        getRowId={(e) => e.id}
        enableSorting={false}
        pagination={false}
        isLoading={journals.isPending || journals.isPlaceholderData}
        onRowClick={(e) => {
          router.push(workspaceHref(slug, `/finance/journals/${e.id}`));
        }}
        error={
          journals.isError
            ? {
                message: errorText(journals.error, 'Could not load the journal.'),
                onRetry: () => void journals.refetch(),
              }
            : null
        }
        toolbar={
          <DataTableToolbar onReset={filtered ? resetFilters : undefined}>
            <SearchInput
              value={q}
              onChange={(value) => {
                setQ(value);
                pager.reset();
              }}
              placeholder="Entry no. or narration"
              aria-label="Search journal entries"
              className="sm:w-72"
            />
            <FilterDropdown
              label="Status"
              options={statusOptions}
              selected={status}
              onChange={(next) => {
                setStatus(next as JournalStatus[]);
                pager.reset();
              }}
            />
          </DataTableToolbar>
        }
        emptyState={
          filtered ? (
            <EmptyState
              icon={SearchX}
              title="No entries match"
              description="Try a different search or filter."
              action={
                <Button variant="outline" onClick={resetFilters}>
                  Clear filters
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={BookOpenText}
              title="No journal entries yet"
              description="Entries appear when demands are issued and payments clear."
            />
          )
        }
        footer={
          pager.rows.length > 0 && !journals.isError ? (
            <DataTablePagination
              pageSize={pageSize}
              onPageSizeChange={(size) => {
                setPageSize(size);
                pager.reset();
              }}
              hasPrevious={pager.hasPrevious}
              hasNext={pager.hasNext}
              onPrevious={pager.previous}
              onNext={() => {
                void pager.next();
              }}
              isLoading={journals.isFetchingNextPage || journals.isPlaceholderData}
              pageLabel={`Page ${String(pager.current + 1)}`}
              summary={`Entries ${String(pager.firstRow)}–${String(pager.firstRow + pager.rows.length - 1)}`}
            />
          ) : undefined
        }
      />
      {canCreate ? (
        <JournalFormDialog
          entry={null}
          open={creating}
          onClose={() => {
            setCreating(false);
          }}
          onSaved={(saved) => {
            router.push(workspaceHref(slug, `/finance/journals/${saved.id}`));
          }}
        />
      ) : null}
    </div>
  );
}
