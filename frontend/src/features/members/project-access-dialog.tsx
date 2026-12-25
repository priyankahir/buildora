'use client';

import { Loader2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import type { MemberDto, RoleDto } from '@buildora/shared';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useSetProjectRoles } from '@/features/organizations/api';
import { useProjects } from '@/features/projects/api';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { ApiError } from '@/lib/api-client';
import { RolePicker } from './member-dialogs';

/** The form inside the dialog; remounted per member/project so its state starts fresh. */
function ProjectAccessForm({
  member,
  roles,
  onClose,
}: {
  member: MemberDto;
  roles: RoleDto[];
  onClose: () => void;
}) {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const projects = useProjects(orgId);
  const save = useSetProjectRoles(orgId);
  // Active projects, plus any project the member already has access to that the list
  // leaves out (archived): access to those can still be removed.
  const activeProjects = projects.data?.data ?? [];
  const projectList = [
    ...activeProjects.map((p) => ({ id: p.id, label: `${p.name} (${p.code})` })),
    ...member.projectGrants
      .filter((g) => !activeProjects.some((p) => p.id === g.projectId))
      .map((g) => ({ id: g.projectId, label: g.projectName })),
  ];
  const [projectId, setProjectId] = useState<string>(member.projectGrants[0]?.projectId ?? '');
  const current = member.projectGrants.find((g) => g.projectId === projectId);
  const [roleIds, setRoleIds] = useState<string[]>(current?.roleIds ?? []);
  const [error, setError] = useState<string | null>(null);
  // The Owner role always applies to the whole organization.
  const scopedRoles = roles.filter((r) => r.systemKey !== 'ORG_OWNER');

  return (
    <>
      <div className="grid gap-4">
        {member.projectGrants.length > 0 ? (
          <div className="rounded-md bg-muted/50 px-3 py-2 text-[13px]">
            <p className="font-medium">Current project access</p>
            <ul className="mt-1 space-y-0.5 text-muted-foreground">
              {member.projectGrants.map((g) => (
                <li key={g.projectId}>
                  {g.projectName}: {g.roles.join(', ')}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <div className="grid gap-1.5">
          <Label htmlFor="project-access-project">Project</Label>
          <Select
            value={projectId}
            onValueChange={(id) => {
              setProjectId(id);
              setRoleIds(member.projectGrants.find((g) => g.projectId === id)?.roleIds ?? []);
              setError(null);
            }}
            disabled={projects.isPending}
          >
            <SelectTrigger id="project-access-project" className="w-full">
              <SelectValue
                placeholder={projects.isPending ? 'Loading projects…' : 'Choose a project'}
              />
            </SelectTrigger>
            <SelectContent>
              {projectList.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {projects.isError ? (
            <p className="text-[13px] text-danger-text">
              {projects.error instanceof ApiError
                ? projects.error.message
                : 'Could not load the projects.'}
            </p>
          ) : !projects.isPending && projectList.length === 0 ? (
            <p className="text-[13px] text-muted-foreground">There are no active projects yet.</p>
          ) : null}
        </div>
        {projectId ? (
          <RolePicker roles={scopedRoles} value={roleIds} onChange={setRoleIds} />
        ) : null}
        {error ? (
          <p
            role="alert"
            className="rounded-md bg-danger-soft px-3 py-2 text-[13px] text-danger-text"
          >
            {error}
          </p>
        ) : null}
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose} disabled={save.isPending}>
          Cancel
        </Button>
        <Button
          disabled={!projectId || save.isPending}
          onClick={() =>
            save.mutate(
              { memberId: member.id, projectId, roleIds },
              {
                onSuccess: () => {
                  toast.success(
                    roleIds.length > 0 ? 'Project access saved' : 'Project access removed',
                  );
                  onClose();
                },
                onError: (e) =>
                  setError(e instanceof ApiError ? e.message : 'Could not save project access.'),
              },
            )
          }
        >
          {save.isPending ? <Loader2 className="animate-spin" aria-hidden /> : null}
          {roleIds.length === 0 && current ? 'Remove access' : 'Save access'}
        </Button>
      </DialogFooter>
    </>
  );
}

/**
 * Give a member roles that apply only inside one project — e.g. a sales executive
 * who should see Skyline Residency and nothing else. The API enforces the same
 * escalation rules as organization-wide roles.
 */
export function ProjectAccessDialog({
  member,
  roles,
  onClose,
}: {
  member: MemberDto | null;
  roles: RoleDto[];
  onClose: () => void;
}) {
  return (
    <Dialog
      open={member !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Project access for {member?.fullName ?? ''}</DialogTitle>
          <DialogDescription>
            These roles apply only inside the chosen project, on top of the member’s
            organization-wide roles. Leave every role unticked to remove access.
          </DialogDescription>
        </DialogHeader>
        {member ? (
          <ProjectAccessForm key={member.id} member={member} roles={roles} onClose={onClose} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
