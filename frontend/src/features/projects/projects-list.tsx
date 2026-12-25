'use client';

import { Building2, FolderKanban, MapPin, Plus } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useDeferredValue, useRef, useState } from 'react';
import { LABELS, PROJECT_STATUSES, type ProjectDto } from '@buildora/shared';
import { workspaceHref } from '@/components/layout/navigation';
import { PageHeader } from '@/components/shared/page-header';
import { SearchInput } from '@/components/shared/search-input';
import { EmptyState, ErrorState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useCan, useWorkspace } from '@/features/workspace/workspace-context';
import { ApiError } from '@/lib/api-client';
import { formatNumber } from '@/lib/format';
import { useProjects } from './api';
import { ProjectFormDialog } from './project-form-dialog';
import { useCanSomewhere } from './permissions';

const ALL = 'all';

/** Share of sold-or-booked units, for the progress bar on each card. */
function salesProgress(p: ProjectDto) {
  const c = p.unitCounts;
  const total = Object.values(c).reduce((a, b) => a + b, 0);
  const sold = c.BOOKED + c.SOLD;
  return {
    total,
    sold,
    available: c.AVAILABLE,
    pct: total > 0 ? Math.round((sold / total) * 100) : 0,
  };
}

function ProjectCard({ project, slug }: { project: ProjectDto; slug: string }) {
  const s = salesProgress(project);
  return (
    <Link
      href={workspaceHref(slug, `/projects/${project.id}`)}
      className="group flex flex-col gap-4 rounded-lg border bg-card p-5 transition-colors hover:border-primary/40 hover:bg-accent/30 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate font-semibold group-hover:text-primary">{project.name}</p>
          <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
            <span className="font-mono">{project.code}</span>
            {project.city ? (
              <>
                <span aria-hidden>·</span>
                <MapPin aria-hidden className="size-3" />
                <span className="truncate">{project.city}</span>
              </>
            ) : null}
          </p>
        </div>
        <Badge variant="secondary" className="shrink-0">
          {LABELS.projectStatus[project.status]}
        </Badge>
      </div>
      <div className="grid grid-cols-3 gap-2 text-center">
        <div className="rounded-md bg-muted/50 px-2 py-2">
          <p className="text-lg font-semibold tabular-nums">{formatNumber(s.total)}</p>
          <p className="text-[11px] text-muted-foreground">Units</p>
        </div>
        <div className="rounded-md bg-success-soft px-2 py-2">
          <p className="text-lg font-semibold text-success-text tabular-nums">
            {formatNumber(s.available)}
          </p>
          <p className="text-[11px] text-success-text">Available</p>
        </div>
        <div className="rounded-md bg-info-soft px-2 py-2">
          <p className="text-lg font-semibold text-info-text tabular-nums">
            {formatNumber(s.sold)}
          </p>
          <p className="text-[11px] text-info-text">Booked/sold</p>
        </div>
      </div>
      <div>
        <div className="mb-1 flex justify-between text-xs text-muted-foreground">
          <span>
            {LABELS.projectType[project.projectType]} · {project.buildingCount}{' '}
            {project.buildingCount === 1 ? 'building' : 'buildings'}
          </span>
          <span className="tabular-nums">{s.pct}% sold</span>
        </div>
        <div
          className="h-1.5 overflow-hidden rounded-full bg-muted"
          role="progressbar"
          aria-label={`${project.name} sales progress`}
          aria-valuenow={s.pct}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div className="h-full rounded-full bg-primary" style={{ width: `${s.pct}%` }} />
        </div>
      </div>
    </Link>
  );
}

/**
 * Projects: every project the member may see, as cards. `startCreating` opens the
 * create dialog on arrival (the /projects/new shortcut); closing it returns to /projects.
 */
export function ProjectsList({ startCreating = false }: { startCreating?: boolean }) {
  const { context } = useWorkspace();
  const router = useRouter();
  const slug = context.organization.slug;
  const canCreate = useCan('project.create');
  const canView = useCanSomewhere('project.view');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<string>(ALL);
  const deferredQ = useDeferredValue(q);
  const projects = useProjects(context.organization.id, {
    q: deferredQ.trim().length >= 2 ? deferredQ.trim() : undefined,
    status: status === ALL ? undefined : status,
  });
  const [creating, setCreating] = useState(startCreating && canCreate);
  const createdRef = useRef(false);
  const rows = projects.data?.data ?? [];
  const filtered = Boolean(deferredQ.trim()) || status !== ALL;

  if (!canView) {
    return (
      <div className="space-y-6">
        <PageHeader title="Projects" />
        <p className="text-muted-foreground">You do not have access to any project yet.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Projects"
        description="Your developments, their buildings and every unit for sale."
        actions={
          canCreate ? (
            <Button onClick={() => setCreating(true)}>
              <Plus aria-hidden /> New project
            </Button>
          ) : null
        }
      />

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <SearchInput
          value={q}
          onChange={setQ}
          placeholder="Search by name, code or city"
          className="sm:max-w-xs"
        />
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger className="w-full sm:w-48" aria-label="Filter by stage">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All stages</SelectItem>
            {PROJECT_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {LABELS.projectStatus[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {projects.isPending ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-52 rounded-lg" />
          ))}
        </div>
      ) : projects.isError ? (
        <ErrorState
          message={projects.error instanceof ApiError ? projects.error.message : undefined}
          onRetry={() => void projects.refetch()}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={filtered ? Building2 : FolderKanban}
          title={filtered ? 'No projects match' : 'No projects yet'}
          description={
            filtered
              ? 'Try a different search or stage.'
              : 'Create your first project, then add its towers and units.'
          }
          action={
            canCreate && !filtered ? (
              <Button onClick={() => setCreating(true)}>
                <Plus aria-hidden /> New project
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {rows.map((p) => (
            <ProjectCard key={p.id} project={p} slug={slug} />
          ))}
        </div>
      )}

      <ProjectFormDialog
        open={creating}
        project={null}
        onClose={() => {
          setCreating(false);
          // Cancelled on /projects/new: back to the plain list. (After a create, the
          // dialog navigates to the new project first and calls onClose afterwards.)
          if (startCreating && !createdRef.current) {
            router.replace(workspaceHref(slug, '/projects'));
          }
        }}
        onCreated={(p) => {
          createdRef.current = true;
          router.push(workspaceHref(slug, `/projects/${p.id}`));
        }}
      />
    </div>
  );
}
