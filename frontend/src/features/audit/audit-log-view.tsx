'use client';

import { ScrollText } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  AUDIT_ACTION_LABELS,
  AUDIT_ACTIONS,
  AUDIT_ENTITY_TYPES,
  type AuditAction,
  type AuditEntityType,
  type AuditLogDto,
  type AuditValue,
} from '@buildora/shared';
import { DataTable, dataTableColumns } from '@/components/shared/data-table/data-table';
import { DataTablePagination } from '@/components/shared/data-table/data-table-pagination';
import { DataTableToolbar } from '@/components/shared/data-table/data-table-toolbar';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useAuditLogs, type AuditLogFilters } from '@/features/organizations/api';
import { useCan, useWorkspace } from '@/features/workspace/workspace-context';
import { ApiError } from '@/lib/api-client';
import { formatDate } from '@/lib/format';

const ENTITY_LABELS: Record<AuditEntityType, string> = {
  organization: 'Organization',
  member: 'Member',
  invitation: 'Invitation',
  role: 'Role',
  project: 'Project',
  building: 'Building',
  unit: 'Unit',
  lead_source: 'Lead source',
  lead: 'Lead',
  site_visit: 'Site visit',
  customer: 'Customer',
  payment_plan: 'Payment plan',
  booking: 'Booking',
  account: 'Account',
  fiscal_year: 'Fiscal year',
  journal_entry: 'Journal entry',
  invoice: 'Demand',
  payment: 'Payment',
  vendor: 'Vendor',
  inventory_item: 'Inventory item',
  warehouse: 'Warehouse',
  stock_document: 'Stock movement',
  approval_rule: 'Approval rule',
  approval_request: 'Approval request',
  purchase_request: 'Purchase request',
  quotation: 'Quotation',
  purchase_order: 'Purchase order',
  vendor_bill: 'Vendor bill',
  vendor_payment: 'Vendor payment',
  expense_claim: 'Expense claim',
};

const FIELD_LABELS: Record<string, string> = {
  status: 'Status',
  roles: 'Roles',
  name: 'Name',
  description: 'Description',
  permissions: 'Permissions',
  permissionsAdded: 'Permissions added',
  permissionsRemoved: 'Permissions removed',
  legalName: 'Legal name',
  gstin: 'GSTIN',
  pan: 'PAN',
  email: 'Email',
  requireMfa: 'Require two-factor',
  slug: 'Address',
  invitationId: 'Invitation',
};

function formatValue(value: AuditValue | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  if (Array.isArray(value)) return value.length > 0 ? value.join(', ') : '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return String(value);
}

/** "Status: ACTIVE → SUSPENDED" lines from the before/after snapshots. */
export function describeChanges(entry: Pick<AuditLogDto, 'before' | 'after'>): string[] {
  const before = entry.before ?? {};
  const after = entry.after ?? {};
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
    (k) => k !== 'invitationId',
  );
  return keys.map((key) => {
    const label = FIELD_LABELS[key] ?? key;
    if (!(key in before)) return `${label}: ${formatValue(after[key])}`;
    if (!(key in after)) return `${label}: ${formatValue(before[key])}`;
    return `${label}: ${formatValue(before[key])} → ${formatValue(after[key])}`;
  });
}

const helper = dataTableColumns<AuditLogDto>();
const columns = helper.columns([
  helper.accessor('createdAt', {
    header: 'When',
    cell: (info) => (
      <span className="whitespace-nowrap">{formatDate(info.getValue(), { withTime: true })}</span>
    ),
  }),
  helper.accessor('actor', {
    header: 'Who',
    cell: (info) => info.getValue()?.name ?? 'System',
  }),
  helper.accessor('action', {
    header: 'What happened',
    cell: (info) => (
      <div className="min-w-44 whitespace-normal">
        <div className="font-medium">{AUDIT_ACTION_LABELS[info.getValue()]}</div>
        {info.row.original.entityLabel ? (
          <div className="text-xs text-muted-foreground">
            {ENTITY_LABELS[info.row.original.entityType]}: {info.row.original.entityLabel}
          </div>
        ) : null}
      </div>
    ),
  }),
  helper.display({
    id: 'changes',
    header: 'Details',
    cell: (info) => {
      const lines = describeChanges(info.row.original);
      return lines.length > 0 ? (
        <ul className="max-w-md min-w-56 space-y-0.5 text-xs whitespace-normal">
          {lines.map((line) => (
            <li key={line} className="break-words">
              {line}
            </li>
          ))}
        </ul>
      ) : (
        <span className="text-muted-foreground">—</span>
      );
    },
  }),
]);

const ALL = 'all';
const EMPTY_ROWS: AuditLogDto[] = [];
const DEFAULT_PAGE_SIZE = 25;

/** Settings → Audit log: who changed what, newest first. Read-only by design. */
export function AuditLogView() {
  const { context } = useWorkspace();
  const canView = useCan('org.audit.view');
  const [action, setAction] = useState<AuditAction | undefined>();
  const [entityType, setEntityType] = useState<AuditEntityType | undefined>();
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [pageIndex, setPageIndex] = useState(0);
  const filters = useMemo<AuditLogFilters>(
    () => ({ ...(action ? { action } : {}), ...(entityType ? { entityType } : {}) }),
    [action, entityType],
  );
  const logs = useAuditLogs(context.organization.id, filters, canView, pageSize);

  // Server cursor pagination, shown one page at a time. Pages already fetched stay
  // cached, so "Previous" is instant and "Next" only fetches a page we have not seen.
  const pages = logs.data?.pages;
  const loadedPages = pages?.length ?? 0;
  const current = Math.min(pageIndex, Math.max(loadedPages - 1, 0));
  const rows = pages?.[current]?.data ?? EMPTY_ROWS;
  const firstRow = (pages?.slice(0, current) ?? []).reduce((n, p) => n + p.data.length, 0) + 1;
  const hasNext = current + 1 < loadedPages || Boolean(logs.hasNextPage);

  const goNext = async () => {
    if (current + 1 < loadedPages) {
      setPageIndex(current + 1);
      return;
    }
    const result = await logs.fetchNextPage();
    if (!result.isError && (result.data?.pages.length ?? 0) > current + 1) {
      setPageIndex(current + 1);
    }
  };

  const filtersActive = Boolean(action || entityType);
  const resetFilters = () => {
    setAction(undefined);
    setEntityType(undefined);
    setPageIndex(0);
  };

  if (!canView) {
    return (
      <div className="space-y-6">
        <PageHeader title="Audit log" />
        <p className="text-muted-foreground">You do not have permission to view the audit log.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Audit log"
        description="A permanent record of changes to members, roles, invitations, projects and settings. Entries can never be edited or deleted."
      />

      <DataTable
        caption="Audit log, newest first"
        columns={columns}
        data={rows}
        getRowId={(r) => r.id}
        // The server returns newest first and pages by cursor; sorting one page in the
        // browser would be misleading.
        enableSorting={false}
        pagination={false}
        isLoading={logs.isPending}
        error={
          logs.isError
            ? {
                message:
                  logs.error instanceof ApiError
                    ? logs.error.message
                    : 'Could not load the audit log.',
                onRetry: () => void logs.refetch(),
              }
            : null
        }
        toolbar={
          <DataTableToolbar onReset={filtersActive ? resetFilters : undefined}>
            <Select
              value={action ?? ALL}
              onValueChange={(v) => {
                setAction(v === ALL ? undefined : (v as AuditAction));
                setPageIndex(0);
              }}
            >
              <SelectTrigger className="w-full sm:w-56" aria-label="Filter by action">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All actions</SelectItem>
                {AUDIT_ACTIONS.map((a) => (
                  <SelectItem key={a} value={a}>
                    {AUDIT_ACTION_LABELS[a]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              value={entityType ?? ALL}
              onValueChange={(v) => {
                setEntityType(v === ALL ? undefined : (v as AuditEntityType));
                setPageIndex(0);
              }}
            >
              <SelectTrigger className="w-full sm:w-44" aria-label="Filter by type">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>Everything</SelectItem>
                {AUDIT_ENTITY_TYPES.map((t) => (
                  <SelectItem key={t} value={t}>
                    {ENTITY_LABELS[t]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </DataTableToolbar>
        }
        emptyState={
          filtersActive ? (
            <EmptyState
              title="No entries match these filters"
              description="Try another action or type, or clear the filters."
              action={
                <Button variant="outline" onClick={resetFilters}>
                  Clear filters
                </Button>
              }
            />
          ) : (
            <EmptyState icon={ScrollText} title="No activity recorded yet" />
          )
        }
        footer={
          rows.length > 0 && !logs.isError ? (
            <DataTablePagination
              pageSize={pageSize}
              onPageSizeChange={(size) => {
                setPageSize(size);
                setPageIndex(0);
              }}
              hasPrevious={current > 0}
              hasNext={hasNext}
              onPrevious={() => {
                setPageIndex(Math.max(current - 1, 0));
              }}
              onNext={() => {
                void goNext();
              }}
              isLoading={logs.isFetchingNextPage}
              pageLabel={`Page ${String(current + 1)}`}
              summary={`Entries ${String(firstRow)}–${String(firstRow + rows.length - 1)}`}
            />
          ) : undefined
        }
      />
    </div>
  );
}
