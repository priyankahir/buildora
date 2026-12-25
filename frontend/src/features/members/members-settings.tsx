'use client';

import { MoreHorizontal, UserPlus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import type { MemberDto, RoleDto } from '@buildora/shared';
import { ConfirmationDialog } from '@/components/shared/confirmation-dialog';
import { DataTable, dataTableColumns } from '@/components/shared/data-table/data-table';
import { PageHeader } from '@/components/shared/page-header';
import { StatusBadge } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  useInvitations,
  useMembers,
  useRemoveMember,
  useRevokeInvitation,
  useRoles,
  useSetMemberStatus,
} from '@/features/organizations/api';
import { useCan, useWorkspace } from '@/features/workspace/workspace-context';
import { ApiError } from '@/lib/api-client';
import { formatDate } from '@/lib/format';
import { InviteMemberDialog, MemberRolesDialog } from './member-dialogs';

const helper = dataTableColumns<MemberDto>();
const baseColumns = helper.columns([
  helper.accessor('fullName', {
    header: 'Name',
    cell: (info) => (
      <div>
        <div className="font-medium">{info.getValue()}</div>
        <div className="text-xs text-muted-foreground">{info.row.original.email}</div>
      </div>
    ),
  }),
  helper.accessor('roles', { header: 'Roles', cell: (info) => info.getValue().join(', ') || '—' }),
  helper.accessor('status', {
    header: 'Status',
    cell: (info) => <StatusBadge status={info.getValue()} />,
  }),
  helper.accessor('joinedAt', { header: 'Joined', cell: (info) => formatDate(info.getValue()) }),
]);

function errorMessage(error: unknown): string {
  return error instanceof ApiError ? error.message : 'Something went wrong. Please try again.';
}

export function MembersSettings() {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const canManage = useCan('org.member.manage');
  const canInvite = useCan('org.member.invite');
  const canView = useCan('org.member.view');

  const members = useMembers(orgId);
  const roles = useRoles(orgId);
  const invitations = useInvitations(orgId, canView);
  const setStatus = useSetMemberStatus(orgId);
  const remove = useRemoveMember(orgId);
  const revokeInvitation = useRevokeInvitation(orgId);

  const [inviteOpen, setInviteOpen] = useState(false);
  const [editing, setEditing] = useState<MemberDto | null>(null);
  const [removing, setRemoving] = useState<MemberDto | null>(null);

  const memberId = context.memberId;
  const setStatusMutate = setStatus.mutate;
  // Stable column definitions (TanStack Table v9 expects stable inputs).
  const columns = useMemo(
    () =>
      canManage
        ? helper.columns([
            ...baseColumns,
            helper.display({
              id: 'actions',
              header: () => <span className="sr-only">Actions</span>,
              meta: { align: 'right' },
              cell: (info) => {
                const member = info.row.original;
                if (member.id === memberId)
                  return <span className="text-xs text-muted-foreground">You</span>;
                return (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Actions for ${member.fullName}`}
                      >
                        <MoreHorizontal />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => setEditing(member)}>
                        Change roles
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onSelect={() => {
                          const next = member.status === 'SUSPENDED' ? 'ACTIVE' : 'SUSPENDED';
                          setStatusMutate(
                            { memberId: member.id, status: next },
                            {
                              onSuccess: () =>
                                toast.success(
                                  next === 'ACTIVE' ? 'Member reactivated' : 'Member suspended',
                                ),
                              onError: (e) => toast.error(errorMessage(e)),
                            },
                          );
                        }}
                      >
                        {member.status === 'SUSPENDED' ? 'Reactivate' : 'Suspend'}
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem variant="destructive" onSelect={() => setRemoving(member)}>
                        Remove from organization
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                );
              },
            }),
          ])
        : baseColumns,
    [canManage, memberId, setStatusMutate],
  );

  if (!canView) {
    return (
      <div className="space-y-6">
        <PageHeader title="Members" />
        <p className="text-muted-foreground">You do not have permission to view members.</p>
      </div>
    );
  }

  const roleList: RoleDto[] = roles.data ?? [];
  const pending = invitations.data ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Members"
        description="People who can access this organization, and what they can do."
        actions={
          canInvite ? (
            <Button onClick={() => setInviteOpen(true)} disabled={roles.isPending}>
              <UserPlus aria-hidden /> Invite member
            </Button>
          ) : null
        }
      />

      <DataTable
        caption="Organization members"
        columns={columns}
        data={members.data?.data ?? []}
        getRowId={(m) => m.id}
        isLoading={members.isPending}
        error={
          members.isError
            ? { message: errorMessage(members.error), onRetry: () => void members.refetch() }
            : null
        }
      />

      {pending.length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-base font-medium">Pending invitations</h2>
          <ul className="divide-y rounded-lg border bg-card">
            {pending.map((inv) => (
              <li
                key={inv.id}
                className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div>
                  <p className="font-medium">{inv.email}</p>
                  <p className="text-xs text-muted-foreground">
                    {inv.roles.join(', ')} · invited by {inv.invitedBy} · expires{' '}
                    {formatDate(inv.expiresAt)}
                  </p>
                </div>
                {canInvite ? (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      revokeInvitation.mutate(inv.id, {
                        onSuccess: () => toast.success('Invitation revoked'),
                        onError: (e) => toast.error(errorMessage(e)),
                      })
                    }
                  >
                    Revoke
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <InviteMemberDialog open={inviteOpen} onOpenChange={setInviteOpen} roles={roleList} />
      <MemberRolesDialog member={editing} onClose={() => setEditing(null)} roles={roleList} />
      <ConfirmationDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
        tone="danger"
        title={`Remove ${removing?.fullName ?? 'member'}?`}
        description="They lose access to this organization immediately. Their past activity is kept."
        confirmLabel="Remove member"
        onConfirm={async () => {
          if (!removing) return;
          try {
            await remove.mutateAsync(removing.id);
            toast.success('Member removed');
          } catch (e) {
            toast.error(errorMessage(e));
            throw e;
          }
        }}
      />
    </div>
  );
}
