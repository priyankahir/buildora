'use client';

import { MoreHorizontal, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { ALL_PERMISSION_KEYS, type RoleDto } from '@buildora/shared';
import { ConfirmationDialog } from '@/components/shared/confirmation-dialog';
import { DataTable, dataTableColumns } from '@/components/shared/data-table/data-table';
import { PageHeader } from '@/components/shared/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useDeleteRole, useRoles } from '@/features/organizations/api';
import { useCan, useWorkspace } from '@/features/workspace/workspace-context';
import { ApiError } from '@/lib/api-client';
import { RoleEditorDialog } from './role-editor';

const EMPTY_ROLES: RoleDto[] = [];

const helper = dataTableColumns<RoleDto>();
const baseColumns = helper.columns([
  helper.accessor('name', {
    header: 'Role',
    cell: (info) => (
      <div className="min-w-48">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium">
          {info.getValue()}
          <Badge variant={info.row.original.isSystem ? 'secondary' : 'outline'}>
            {info.row.original.isSystem ? 'Built-in' : 'Custom'}
          </Badge>
        </div>
        {info.row.original.description ? (
          <div className="mt-0.5 max-w-md text-xs whitespace-normal text-muted-foreground">
            {info.row.original.description}
          </div>
        ) : null}
      </div>
    ),
  }),
  helper.accessor('permissions', {
    header: 'Permissions',
    // Sort by how many permissions the role grants, not alphabetically.
    sortFn: (a, b) => a.original.permissions.length - b.original.permissions.length,
    cell: (info) => `${info.getValue().length} of ${ALL_PERMISSION_KEYS.length}`,
  }),
  helper.accessor('memberCount', {
    header: 'Members',
    meta: { align: 'right' },
    cell: (info) => info.getValue(),
  }),
]);

function errorMessage(error: unknown): string {
  return error instanceof ApiError ? error.message : 'Something went wrong. Please try again.';
}

/** Settings → Roles & permissions: built-in and custom roles, with the role editor. */
export function RolesSettings() {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const canView = useCan('org.role.view');
  const canManage = useCan('org.role.manage');
  const roles = useRoles(orgId);
  const remove = useDeleteRole(orgId);
  const [editing, setEditing] = useState<RoleDto | null>(null);
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<RoleDto | null>(null);

  const columns = useMemo(
    () =>
      helper.columns([
        ...baseColumns,
        helper.display({
          id: 'actions',
          header: () => <span className="sr-only">Actions</span>,
          meta: { align: 'right', headerClassName: 'w-14' },
          cell: (info) => {
            const role = info.row.original;
            const editable = canManage && role.systemKey !== 'ORG_OWNER';
            return (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${role.name}`}>
                    <MoreHorizontal />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => setEditing(role)}>
                    {editable ? 'Edit permissions' : 'View permissions'}
                  </DropdownMenuItem>
                  {canManage && !role.isSystem ? (
                    <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(role)}>
                      Delete role
                    </DropdownMenuItem>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
            );
          },
        }),
      ]),
    [canManage],
  );

  if (!canView) {
    return (
      <div className="space-y-6">
        <PageHeader title="Roles & permissions" />
        <p className="text-muted-foreground">You do not have permission to view roles.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Roles & permissions"
        description="A role is a set of permissions. Members can hold several roles; they get every permission from all of them."
        actions={
          canManage ? (
            <Button onClick={() => setCreating(true)}>
              <Plus aria-hidden /> New role
            </Button>
          ) : null
        }
      />

      <DataTable
        caption="Roles"
        columns={columns}
        data={roles.data ?? EMPTY_ROLES}
        getRowId={(r) => r.id}
        itemLabel="roles"
        isLoading={roles.isPending}
        error={
          roles.isError
            ? { message: errorMessage(roles.error), onRetry: () => void roles.refetch() }
            : null
        }
      />

      <RoleEditorDialog
        open={creating || editing !== null}
        role={editing}
        onClose={() => {
          setCreating(false);
          setEditing(null);
        }}
      />
      <ConfirmationDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        tone="danger"
        title={`Delete the role "${deleting?.name ?? ''}"?`}
        description="Only roles that nobody holds can be deleted. This cannot be undone."
        confirmLabel="Delete role"
        onConfirm={async () => {
          if (!deleting) return;
          try {
            await remove.mutateAsync(deleting.id);
            toast.success('Role deleted');
          } catch (e) {
            toast.error(errorMessage(e));
            throw e;
          }
        }}
      />
    </div>
  );
}
