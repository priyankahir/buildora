'use client';

import { Eye, MailPlus, MoreHorizontal, UserPlus, Users } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import type { InvitationDto, MemberDto, RoleDto } from '@buildora/shared';
import { ConfirmationDialog } from '@/components/shared/confirmation-dialog';
import { DataTable, dataTableColumns } from '@/components/shared/data-table/data-table';
import { DataTableToolbar } from '@/components/shared/data-table/data-table-toolbar';
import { FilterDropdown, type FilterOption } from '@/components/shared/filter-dropdown';
import { PageHeader } from '@/components/shared/page-header';
import { SearchInput } from '@/components/shared/search-input';
import { EmptyState } from '@/components/shared/states';
import { StatusBadge } from '@/components/shared/status-badge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  useAllMembers,
  useInvitations,
  useRemoveMember,
  useRevokeInvitation,
  useRoles,
  useSetMemberStatus,
} from '@/features/organizations/api';
import { workspaceHref } from '@/components/layout/navigation';
import { useStartImpersonation } from '@/features/impersonation/api';
import { useCan, useWorkspace } from '@/features/workspace/workspace-context';
import { ApiError } from '@/lib/api-client';
import { formatDate } from '@/lib/format';
import { InviteMemberDialog, MemberRolesDialog } from './member-dialogs';
import { ProjectAccessDialog } from './project-access-dialog';

const EMPTY_MEMBERS: MemberDto[] = [];
const EMPTY_INVITATIONS: InvitationDto[] = [];
const EMPTY_ROLES: RoleDto[] = [];

const STATUS_OPTIONS: FilterOption[] = [
  { value: 'ACTIVE', label: 'Active' },
  { value: 'SUSPENDED', label: 'Suspended' },
  { value: 'INVITED', label: 'Invited' },
];

const helper = dataTableColumns<MemberDto>();
const baseColumns = helper.columns([
  helper.accessor('fullName', {
    header: 'Name',
    cell: (info) => (
      <div className="min-w-40">
        <div className="font-medium">{info.getValue()}</div>
        <div className="text-xs text-muted-foreground">{info.row.original.email}</div>
      </div>
    ),
  }),
  helper.accessor('roles', {
    header: 'Roles',
    cell: (info) => {
      const grants = info.row.original.projectGrants.length;
      return (
        <div className="max-w-xs whitespace-normal">
          <div>{info.getValue().join(', ') || '—'}</div>
          {grants > 0 ? (
            <div className="text-xs text-muted-foreground">
              + roles in {grants} {grants === 1 ? 'project' : 'projects'}
            </div>
          ) : null}
        </div>
      );
    },
  }),
  helper.accessor('status', {
    header: 'Status',
    cell: (info) => <StatusBadge status={info.getValue()} />,
  }),
  helper.accessor('joinedAt', { header: 'Joined', cell: (info) => formatDate(info.getValue()) }),
]);

const inviteHelper = dataTableColumns<InvitationDto>();
const baseInvitationColumns = inviteHelper.columns([
  inviteHelper.accessor('email', {
    header: 'Email',
    cell: (info) => <span className="font-medium">{info.getValue()}</span>,
  }),
  inviteHelper.accessor('roles', {
    header: 'Roles',
    cell: (info) => (
      <span className="block max-w-xs whitespace-normal">{info.getValue().join(', ') || '—'}</span>
    ),
  }),
  inviteHelper.accessor('invitedBy', { header: 'Invited by' }),
  inviteHelper.accessor('expiresAt', {
    header: 'Expires',
    cell: (info) => formatDate(info.getValue()),
  }),
]);

function errorMessage(error: unknown): string {
  return error instanceof ApiError ? error.message : 'Something went wrong. Please try again.';
}

function matchesSearch(member: MemberDto, search: string): boolean {
  if (!search) return true;
  const needle = search.toLocaleLowerCase();
  return (
    member.fullName.toLocaleLowerCase().includes(needle) ||
    member.email.toLocaleLowerCase().includes(needle)
  );
}

export function MembersSettings() {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const canManage = useCan('org.member.manage');
  const canInvite = useCan('org.member.invite');
  const canView = useCan('org.member.view');
  const canViewAs = useCan('org.member.impersonate');
  const router = useRouter();

  const members = useAllMembers(orgId, canView);
  const roles = useRoles(orgId);
  const invitations = useInvitations(orgId, canView);
  const setStatus = useSetMemberStatus(orgId);
  const remove = useRemoveMember(orgId);
  const revokeInvitation = useRevokeInvitation(orgId);
  const startViewAs = useStartImpersonation(orgId);

  const [inviteOpen, setInviteOpen] = useState(false);
  const [editing, setEditing] = useState<MemberDto | null>(null);
  const [projectAccess, setProjectAccess] = useState<MemberDto | null>(null);
  const [removing, setRemoving] = useState<MemberDto | null>(null);
  const [viewingAs, setViewingAs] = useState<MemberDto | null>(null);
  const [revoking, setRevoking] = useState<InvitationDto | null>(null);
  const [search, setSearch] = useState('');
  const [statuses, setStatuses] = useState<string[]>([]);

  const allMembers = members.data ?? EMPTY_MEMBERS;
  const filteredMembers = useMemo(
    () =>
      allMembers.filter(
        (m) => matchesSearch(m, search) && (statuses.length === 0 || statuses.includes(m.status)),
      ),
    [allMembers, search, statuses],
  );
  const filtersActive = search !== '' || statuses.length > 0;
  const resetFilters = () => {
    setSearch('');
    setStatuses([]);
  };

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
              meta: { align: 'right', headerClassName: 'w-14' },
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
                      <DropdownMenuItem onSelect={() => setProjectAccess(member)}>
                        Project access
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
                      {canViewAs && member.status === 'ACTIVE' ? (
                        <DropdownMenuItem onSelect={() => setViewingAs(member)}>
                          <Eye aria-hidden />
                          View as {member.fullName.split(' ')[0]}
                        </DropdownMenuItem>
                      ) : null}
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
    [canManage, canViewAs, memberId, setStatusMutate],
  );

  const invitationColumns = useMemo(
    () =>
      canInvite
        ? inviteHelper.columns([
            ...baseInvitationColumns,
            inviteHelper.display({
              id: 'actions',
              header: () => <span className="sr-only">Actions</span>,
              meta: { align: 'right' },
              cell: (info) => (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setRevoking(info.row.original)}
                  aria-label={`Revoke invitation for ${info.row.original.email}`}
                >
                  Revoke
                </Button>
              ),
            }),
          ])
        : baseInvitationColumns,
    [canInvite],
  );

  if (!canView) {
    return (
      <div className="space-y-6">
        <PageHeader title="Members" />
        <p className="text-muted-foreground">You do not have permission to view members.</p>
      </div>
    );
  }

  const roleList = roles.data ?? EMPTY_ROLES;
  const pending = invitations.data ?? EMPTY_INVITATIONS;

  return (
    <div className="space-y-8">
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
        data={filteredMembers}
        getRowId={(m) => m.id}
        initialSorting={[{ id: 'fullName', desc: false }]}
        itemLabel="members"
        isLoading={members.isPending}
        error={
          members.isError
            ? { message: errorMessage(members.error), onRetry: () => void members.refetch() }
            : null
        }
        toolbar={
          <DataTableToolbar onReset={filtersActive ? resetFilters : undefined}>
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder="Search name or email…"
              aria-label="Search members"
            />
            <FilterDropdown
              label="Status"
              options={STATUS_OPTIONS}
              selected={statuses}
              onChange={setStatuses}
            />
          </DataTableToolbar>
        }
        emptyState={
          filtersActive ? (
            <EmptyState
              title="No members match"
              description="Try a different name or email, or clear the filters."
              action={
                <Button variant="outline" onClick={resetFilters}>
                  Clear filters
                </Button>
              }
            />
          ) : (
            <EmptyState icon={Users} title="No members yet" />
          )
        }
      />

      {pending.length > 0 ? (
        <section aria-labelledby="pending-invitations" className="space-y-3">
          <div className="flex items-center gap-2">
            <MailPlus aria-hidden className="size-4 text-muted-foreground" />
            <h2 id="pending-invitations" className="text-base font-medium">
              Pending invitations
            </h2>
            <Badge variant="secondary">{pending.length}</Badge>
          </div>
          <p className="text-[13px] text-muted-foreground">
            Sent but not accepted yet. Links expire automatically; revoke one to cancel it now.
          </p>
          <DataTable
            caption="Pending invitations"
            columns={invitationColumns}
            data={pending}
            getRowId={(inv) => inv.id}
            initialSorting={[{ id: 'expiresAt', desc: false }]}
            itemLabel="invitations"
          />
        </section>
      ) : null}

      <InviteMemberDialog open={inviteOpen} onOpenChange={setInviteOpen} roles={roleList} />
      <MemberRolesDialog member={editing} onClose={() => setEditing(null)} roles={roleList} />
      <ProjectAccessDialog
        member={projectAccess}
        onClose={() => setProjectAccess(null)}
        roles={roleList}
      />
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
      <ConfirmationDialog
        open={viewingAs !== null}
        onOpenChange={(open) => {
          if (!open) setViewingAs(null);
        }}
        title={`View Buildora as ${viewingAs?.fullName ?? 'this member'}?`}
        description={
          <ul className="list-disc space-y-1 pl-5">
            <li>You see exactly the screens and records their roles allow.</li>
            <li>It is read-only: nothing can be changed while you view as them.</li>
            <li>It ends when you stop, or after 30 minutes at the latest.</li>
            <li>They get an email, and it is recorded in the audit log.</li>
          </ul>
        }
        confirmLabel="Start viewing"
        onConfirm={async () => {
          if (!viewingAs) return;
          try {
            await startViewAs.mutateAsync(viewingAs.id);
            setViewingAs(null);
            router.push(workspaceHref(context.organization.slug, '/dashboard'));
          } catch (e) {
            toast.error(errorMessage(e));
            throw e;
          }
        }}
      />
      <ConfirmationDialog
        open={revoking !== null}
        onOpenChange={(open) => {
          if (!open) setRevoking(null);
        }}
        tone="danger"
        title="Revoke this invitation?"
        description={`The invitation link sent to ${revoking?.email ?? 'this address'} stops working. You can invite them again later.`}
        confirmLabel="Revoke invitation"
        onConfirm={async () => {
          if (!revoking) return;
          try {
            await revokeInvitation.mutateAsync(revoking.id);
            toast.success('Invitation revoked');
          } catch (e) {
            toast.error(errorMessage(e));
            throw e;
          }
        }}
      />
    </div>
  );
}
