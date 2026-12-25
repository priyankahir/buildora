'use client';

import { Loader2 } from 'lucide-react';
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
import { PageHeader } from '@/components/shared/page-header';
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
      <div>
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
        <ul className="max-w-md space-y-0.5 text-xs">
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

/** Settings → Audit log: who changed what, newest first. Read-only by design. */
export function AuditLogView() {
  const { context } = useWorkspace();
  const canView = useCan('org.audit.view');
  const [action, setAction] = useState<AuditAction | undefined>();
  const [entityType, setEntityType] = useState<AuditEntityType | undefined>();
  const filters = useMemo<AuditLogFilters>(
    () => ({ ...(action ? { action } : {}), ...(entityType ? { entityType } : {}) }),
    [action, entityType],
  );
  const logs = useAuditLogs(context.organization.id, filters, canView);
  const rows = useMemo(() => logs.data?.pages.flatMap((p) => p.data) ?? [], [logs.data]);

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
        description="A permanent record of changes to members, roles, invitations and settings. Entries can never be edited or deleted."
      />

      <div className="flex flex-wrap gap-2">
        <Select
          value={action ?? ALL}
          onValueChange={(v) => setAction(v === ALL ? undefined : (v as AuditAction))}
        >
          <SelectTrigger className="w-56" aria-label="Filter by action">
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
          onValueChange={(v) => setEntityType(v === ALL ? undefined : (v as AuditEntityType))}
        >
          <SelectTrigger className="w-44" aria-label="Filter by type">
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
        {action || entityType ? (
          <Button
            variant="ghost"
            onClick={() => {
              setAction(undefined);
              setEntityType(undefined);
            }}
          >
            Clear filters
          </Button>
        ) : null}
      </div>

      <DataTable
        caption="Audit log"
        columns={columns}
        data={rows}
        getRowId={(r) => r.id}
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
      />

      {logs.hasNextPage ? (
        <div className="flex justify-center">
          <Button
            variant="outline"
            onClick={() => void logs.fetchNextPage()}
            disabled={logs.isFetchingNextPage}
          >
            {logs.isFetchingNextPage ? <Loader2 className="animate-spin" aria-hidden /> : null}
            Load more
          </Button>
        </div>
      ) : null}
    </div>
  );
}
