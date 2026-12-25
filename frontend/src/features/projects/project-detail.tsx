'use client';

import {
  Archive,
  ArrowLeft,
  Building2,
  CircleCheck,
  KeyRound,
  Layers,
  MoreHorizontal,
  Pencil,
  Plus,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import {
  LABELS,
  UNIT_STATUSES,
  UNIT_TYPES,
  floorLabel,
  type BuildingDto,
  type InventoryCellDto,
  type UnitDto,
  type UnitStatus,
  type UnitType,
} from '@buildora/shared';
import { workspaceHref } from '@/components/layout/navigation';
import { ConfirmationDialog } from '@/components/shared/confirmation-dialog';
import { DataTable, dataTableColumns } from '@/components/shared/data-table/data-table';
import { FilterDropdown } from '@/components/shared/filter-dropdown';
import { PageHeader } from '@/components/shared/page-header';
import { SearchInput } from '@/components/shared/search-input';
import { StatCard } from '@/components/shared/stat-card';
import { EmptyState, ErrorState } from '@/components/shared/states';
import { StatusBadge, statusTone } from '@/components/shared/status-badge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { ApiError } from '@/lib/api-client';
import { formatArea, formatDate, formatMoney, formatNumber, humanize } from '@/lib/format';
import { cn } from '@/lib/utils';
import {
  useArchiveProject,
  useBuildingInventory,
  useBuildings,
  useDeleteBuilding,
  useProject,
  useUnits,
} from './api';
import { BulkUnitsDialog, CreateBuildingDialog, EditBuildingDialog } from './building-dialogs';
import { useCanInProject } from './permissions';
import { ProjectFormDialog } from './project-form-dialog';
import { CreateUnitDialog, UnitDrawer } from './unit-panels';

type Tab = 'availability' | 'units' | 'buildings';

const errorText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

/** Colours of chart cells, from the same status → tone mapping as every badge. */
const cellTone: Record<string, string> = {
  success: 'bg-success-soft text-success-text border-success/30 hover:border-success',
  warning: 'bg-warning-soft text-warning-text border-warning/30 hover:border-warning',
  info: 'bg-info-soft text-info-text border-info/30 hover:border-info',
  brand: 'bg-secondary text-primary border-primary/30 hover:border-primary',
  danger: 'bg-danger-soft text-danger-text border-danger/30 hover:border-danger',
  neutral: 'bg-neutral-soft text-neutral-text border-border hover:border-neutral-text',
};

/** Floor-by-floor grid of a building: one coloured tile per unit, top floor first. */
function AvailabilityChart({
  orgId,
  projectId,
  buildings,
  onOpenUnit,
}: {
  orgId: string;
  projectId: string;
  buildings: BuildingDto[];
  onOpenUnit: (id: string) => void;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const buildingId = selected ?? buildings[0]?.id ?? null;
  const building = buildings.find((b) => b.id === buildingId) ?? null;
  const inventory = useBuildingInventory(orgId, projectId, buildingId);

  const byFloor = useMemo(() => {
    const map = new Map<string, InventoryCellDto[]>();
    for (const cell of inventory.data ?? []) {
      map.set(cell.floorId, [...(map.get(cell.floorId) ?? []), cell]);
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.unitNumber.localeCompare(b.unitNumber, undefined, { numeric: true }));
    }
    return map;
  }, [inventory.data]);

  if (buildings.length === 0) {
    return (
      <EmptyState
        icon={Building2}
        title="No buildings yet"
        description="Add a tower, wing or block (or a sector of plots) in the Buildings tab."
      />
    );
  }

  const floors = [...(building?.floors ?? [])].reverse();

  return (
    <div className="space-y-4">
      <div
        role="group"
        aria-label="Choose a building"
        className="scrollbar-thin -mx-1 flex gap-2 overflow-x-auto px-1 pb-1"
      >
        {buildings.map((b) => (
          <Button
            key={b.id}
            size="sm"
            variant={b.id === buildingId ? 'default' : 'outline'}
            aria-pressed={b.id === buildingId}
            className="shrink-0"
            onClick={() => setSelected(b.id)}
          >
            {b.name}
            <span className="ml-1 text-xs opacity-70">{b.unitCount}</span>
          </Button>
        ))}
      </div>

      <ul
        className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground"
        aria-label="Legend"
      >
        {UNIT_STATUSES.map((s) => (
          <li key={s} className="flex items-center gap-1.5">
            <span aria-hidden className={cn('size-3 rounded-sm border', cellTone[statusTone(s)])} />
            {humanize(s)}
          </li>
        ))}
      </ul>

      {inventory.isPending ? (
        <Skeleton className="h-64 rounded-lg" />
      ) : inventory.isError ? (
        <ErrorState
          message={errorText(inventory.error, 'Could not load the units.')}
          onRetry={() => void inventory.refetch()}
        />
      ) : (inventory.data ?? []).length === 0 ? (
        <EmptyState
          icon={Layers}
          title="No units in this building yet"
          description="Use “Add units” in the Buildings tab to create whole floors at once."
        />
      ) : (
        <div className="scrollbar-thin overflow-x-auto rounded-lg border bg-card">
          <table className="w-full border-separate border-spacing-0 text-[12px]">
            <caption className="sr-only">Availability of {building?.name}</caption>
            <tbody>
              {floors.map((floor) => {
                const cells = byFloor.get(floor.id) ?? [];
                return (
                  <tr key={floor.id}>
                    <th
                      scope="row"
                      className="sticky left-0 z-10 w-24 border-b border-r bg-card px-3 py-2 text-left font-medium whitespace-nowrap text-muted-foreground"
                    >
                      {floorLabel(floor.level)}
                    </th>
                    <td className="border-b px-2 py-2">
                      {cells.length === 0 ? (
                        <span className="text-muted-foreground">—</span>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {cells.map((c) => (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() => onOpenUnit(c.id)}
                              title={`${c.unitNumber} · ${humanize(c.status)} · ${formatMoney(c.listPrice)}`}
                              aria-label={`Unit ${c.unitNumber}, ${humanize(c.status)}, ${c.configuration ?? LABELS.unitType[c.unitType]}, ${formatMoney(c.listPrice)}`}
                              className={cn(
                                'min-w-16 rounded-md border px-2 py-1.5 text-left transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                                cellTone[statusTone(c.status)],
                              )}
                            >
                              <span className="block font-semibold">{c.unitNumber}</span>
                              <span className="block text-[10px] opacity-80">
                                {c.configuration ?? LABELS.unitType[c.unitType]}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

const unitHelper = dataTableColumns<UnitDto>();
const unitColumns = unitHelper.columns([
  unitHelper.accessor('unitNumber', {
    header: 'Unit',
    cell: (info) => <span className="font-medium">{info.getValue()}</span>,
  }),
  unitHelper.accessor('buildingName', { header: 'Building' }),
  unitHelper.accessor('floorLevel', {
    header: 'Floor',
    cell: (info) => floorLabel(info.getValue()),
  }),
  unitHelper.accessor((u) => u.configuration ?? LABELS.unitType[u.unitType], {
    id: 'type',
    header: 'Type',
  }),
  unitHelper.accessor((u) => (u.carpetArea === null ? null : Number(u.carpetArea)), {
    id: 'carpetArea',
    header: 'Carpet area',
    meta: { align: 'right' },
    cell: (info) =>
      formatArea(info.row.original.carpetArea, LABELS.areaUnit[info.row.original.areaUnit]),
  }),
  unitHelper.accessor((u) => Number(u.listPrice), {
    id: 'listPrice',
    header: 'List price',
    meta: { align: 'right' },
    cell: (info) => formatMoney(info.row.original.listPrice),
  }),
  unitHelper.accessor('status', {
    header: 'Status',
    cell: (info) => <StatusBadge status={info.getValue()} />,
  }),
]);

/** Stable empty list (the table resets paging when the data reference changes). */
const NO_UNITS: UnitDto[] = [];

const statusOptions = UNIT_STATUSES.map((s) => ({ value: s, label: humanize(s) }));
const typeOptions = UNIT_TYPES.map((t) => ({ value: t, label: LABELS.unitType[t] }));

function UnitsTab({
  orgId,
  projectId,
  onOpenUnit,
}: {
  orgId: string;
  projectId: string;
  onOpenUnit: (id: string) => void;
}) {
  const [status, setStatus] = useState<string[]>([]);
  const [types, setTypes] = useState<string[]>([]);
  const [q, setQ] = useState('');
  const units = useUnits(orgId, projectId, {
    status: status as UnitStatus[],
    unitType: types as UnitType[],
    q: q.trim() || undefined,
  });
  const rows = units.data?.units ?? NO_UNITS;
  const filtered = status.length > 0 || types.length > 0 || q.trim() !== '';

  return (
    <div className="space-y-3">
      <DataTable
        caption="Units"
        itemLabel="units"
        initialSorting={[{ id: 'unitNumber', desc: false }]}
        columns={unitColumns}
        data={rows}
        getRowId={(u) => u.id}
        isLoading={units.isPending}
        onRowClick={(u) => onOpenUnit(u.id)}
        error={
          units.isError
            ? {
                message: errorText(units.error, 'Could not load units.'),
                onRetry: () => void units.refetch(),
              }
            : null
        }
        toolbar={
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <SearchInput
              value={q}
              onChange={setQ}
              placeholder="Search unit number"
              aria-label="Search unit number"
              maxLength={30}
              className="sm:max-w-56"
            />
            <div className="flex flex-wrap gap-2">
              <FilterDropdown
                label="Status"
                options={statusOptions}
                selected={status}
                onChange={setStatus}
              />
              <FilterDropdown
                label="Type"
                options={typeOptions}
                selected={types}
                onChange={setTypes}
              />
              {filtered ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setStatus([]);
                    setTypes([]);
                    setQ('');
                  }}
                >
                  Clear
                </Button>
              ) : null}
            </div>
          </div>
        }
        emptyState={
          <EmptyState
            icon={Layers}
            title={filtered ? 'No units match these filters' : 'No units yet'}
            description={
              filtered ? 'Try different filters.' : 'Add buildings and units in the Buildings tab.'
            }
          />
        }
      />
      {units.data?.truncated ? (
        <p className="text-center text-[13px] text-muted-foreground">
          Showing the first 5,000 matching units. Use the filters to narrow the list.
        </p>
      ) : null}
    </div>
  );
}

function BuildingsTab({
  orgId,
  projectId,
  buildings,
  archived,
}: {
  orgId: string;
  projectId: string;
  buildings: BuildingDto[];
  archived: boolean;
}) {
  const canCreate = useCanInProject(projectId, 'property.create') && !archived;
  const canEdit = useCanInProject(projectId, 'property.edit') && !archived;
  const canDelete = useCanInProject(projectId, 'property.delete') && !archived;
  const remove = useDeleteBuilding(orgId);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<BuildingDto | null>(null);
  const [bulkFor, setBulkFor] = useState<BuildingDto | null>(null);
  const [unitFor, setUnitFor] = useState<BuildingDto | null>(null);
  const [deleting, setDeleting] = useState<BuildingDto | null>(null);

  return (
    <div className="space-y-4">
      {canCreate ? (
        <div className="flex justify-end">
          <Button onClick={() => setAdding(true)}>
            <Plus aria-hidden /> Add building
          </Button>
        </div>
      ) : null}
      {buildings.length === 0 ? (
        <EmptyState
          icon={Building2}
          title="No buildings yet"
          description="Add a tower, wing or block of flats — or a sector of plots / row of villas."
          action={
            canCreate ? (
              <Button onClick={() => setAdding(true)}>
                <Plus aria-hidden /> Add building
              </Button>
            ) : undefined
          }
        />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {buildings.map((b) => {
            const top = b.floors.at(-1)?.level ?? 0;
            const bottom = b.floors[0]?.level ?? 0;
            return (
              <li key={b.id} className="flex flex-col gap-3 rounded-lg border bg-card p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-semibold">{b.name}</p>
                    <p className="text-xs text-muted-foreground">
                      <span className="font-mono">{b.code}</span> · {LABELS.buildingKind[b.kind]}
                    </p>
                  </div>
                  {canEdit || canDelete || canCreate ? (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${b.name}`}>
                          <MoreHorizontal />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        {canCreate ? (
                          <>
                            <DropdownMenuItem onSelect={() => setBulkFor(b)}>
                              Add units (whole floors)
                            </DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => setUnitFor(b)}>
                              Add a single unit
                            </DropdownMenuItem>
                          </>
                        ) : null}
                        {canEdit ? (
                          <DropdownMenuItem onSelect={() => setEditing(b)}>
                            Edit building
                          </DropdownMenuItem>
                        ) : null}
                        {canDelete ? (
                          <>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(b)}>
                              Delete building
                            </DropdownMenuItem>
                          </>
                        ) : null}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  ) : null}
                </div>
                <dl className="grid grid-cols-2 gap-2 text-[13px]">
                  <div className="rounded-md bg-muted/50 px-3 py-2">
                    <dt className="text-xs text-muted-foreground">Floors</dt>
                    <dd className="font-medium">
                      {floorLabel(bottom)} – {floorLabel(top)}
                    </dd>
                  </div>
                  <div className="rounded-md bg-muted/50 px-3 py-2">
                    <dt className="text-xs text-muted-foreground">Units</dt>
                    <dd className="font-medium tabular-nums">{formatNumber(b.unitCount)}</dd>
                  </div>
                </dl>
                {canCreate && b.unitCount === 0 ? (
                  <Button variant="outline" size="sm" onClick={() => setBulkFor(b)}>
                    <Plus aria-hidden /> Add units
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      <CreateBuildingDialog projectId={projectId} open={adding} onClose={() => setAdding(false)} />
      <EditBuildingDialog building={editing} onClose={() => setEditing(null)} />
      <BulkUnitsDialog building={bulkFor} onClose={() => setBulkFor(null)} />
      <CreateUnitDialog building={unitFor} onClose={() => setUnitFor(null)} />
      <ConfirmationDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        tone="danger"
        title={`Delete ${deleting?.name ?? 'building'}?`}
        description="Only buildings without units can be deleted. Its floors are removed too."
        confirmLabel="Delete building"
        onConfirm={async () => {
          if (!deleting) return;
          try {
            await remove.mutateAsync(deleting.id);
            toast.success('Building deleted');
          } catch (e) {
            toast.error(errorText(e, 'Could not delete the building.'));
            throw e;
          }
        }}
      />
    </div>
  );
}

/** A project: summary, availability chart, units and buildings. */
export function ProjectDetail({ projectId }: { projectId: string }) {
  const { context } = useWorkspace();
  const router = useRouter();
  const orgId = context.organization.id;
  const slug = context.organization.slug;
  const project = useProject(orgId, projectId);
  const buildings = useBuildings(orgId, projectId);
  const archiveMutation = useArchiveProject(orgId);
  const canEdit = useCanInProject(projectId, 'project.edit');
  const canArchive = useCanInProject(projectId, 'project.archive');
  const [tab, setTab] = useState<Tab>('availability');
  const [editing, setEditing] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [unitId, setUnitId] = useState<string | null>(null);

  if (project.isPending) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-10 w-72" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
        <Skeleton className="h-80" />
      </div>
    );
  }
  if (project.isError) {
    // 400 = the id in the address is not a valid id at all (typo, truncated link).
    const notFound =
      project.error instanceof ApiError &&
      (project.error.status === 404 || project.error.status === 400);
    return notFound ? (
      <EmptyState
        icon={Building2}
        title="Project not found"
        description="It does not exist, or you do not have access to it."
        action={
          <Button asChild variant="outline">
            <Link href={workspaceHref(slug, '/projects')}>Back to projects</Link>
          </Button>
        }
      />
    ) : (
      <ErrorState
        message={errorText(project.error, 'Could not load the project.')}
        onRetry={() => void project.refetch()}
      />
    );
  }

  const p = project.data;
  const archived = p.archivedAt !== null;
  const counts = p.unitCounts;
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const tabs: { id: Tab; label: string }[] = [
    { id: 'availability', label: 'Availability' },
    { id: 'units', label: `Units (${formatNumber(total)})` },
    { id: 'buildings', label: `Buildings (${p.buildingCount})` },
  ];

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <Link
          href={workspaceHref(slug, '/projects')}
          className="inline-flex items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft aria-hidden className="size-4" /> All projects
        </Link>
        <PageHeader
          title={p.name}
          description={[
            p.code,
            LABELS.projectType[p.projectType],
            [p.city, p.state].filter(Boolean).join(', '),
            p.reraNumber ? `RERA ${p.reraNumber}` : '',
          ]
            .filter(Boolean)
            .join(' · ')}
          actions={
            !archived && (canEdit || canArchive) ? (
              <div className="flex gap-2">
                {canEdit ? (
                  <Button variant="outline" onClick={() => setEditing(true)}>
                    <Pencil aria-hidden /> Edit
                  </Button>
                ) : null}
                {canArchive ? (
                  <Button variant="ghost" onClick={() => setArchiving(true)}>
                    <Archive aria-hidden /> Archive
                  </Button>
                ) : null}
              </div>
            ) : null
          }
        />
        <div className="flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
          <Badge variant="secondary">{LABELS.projectStatus[p.status]}</Badge>
          {archived ? <Badge variant="outline">Archived {formatDate(p.archivedAt)}</Badge> : null}
          {p.expectedCompletionDate ? (
            <span>Expected completion {formatDate(p.expectedCompletionDate)}</span>
          ) : null}
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Total units" value={formatNumber(total)} icon={Layers} />
        <StatCard label="Available" value={formatNumber(counts.AVAILABLE)} icon={CircleCheck} />
        <StatCard
          label="On hold / blocked"
          value={formatNumber(counts.ON_HOLD + counts.BLOCKED)}
          icon={KeyRound}
        />
        <StatCard
          label="Booked / sold"
          value={formatNumber(counts.BOOKED + counts.SOLD)}
          icon={Building2}
        />
      </div>

      <div>
        <div
          role="tablist"
          aria-label="Project sections"
          className="scrollbar-thin -mx-1 mb-4 flex gap-1 overflow-x-auto border-b px-1"
        >
          {tabs.map((t) => (
            <button
              key={t.id}
              id={`tab-${t.id}`}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              aria-controls={`panel-${t.id}`}
              onClick={() => setTab(t.id)}
              className={cn(
                '-mb-px inline-flex h-10 shrink-0 items-center border-b-2 px-3 text-[13px] font-medium whitespace-nowrap transition-colors',
                tab === t.id
                  ? 'border-primary text-foreground'
                  : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
          {buildings.isPending ? (
            <Skeleton className="h-64" />
          ) : buildings.isError ? (
            <ErrorState
              message={errorText(buildings.error, 'Could not load buildings.')}
              onRetry={() => void buildings.refetch()}
            />
          ) : tab === 'availability' ? (
            <AvailabilityChart
              orgId={orgId}
              projectId={projectId}
              buildings={buildings.data}
              onOpenUnit={setUnitId}
            />
          ) : tab === 'units' ? (
            <UnitsTab orgId={orgId} projectId={projectId} onOpenUnit={setUnitId} />
          ) : (
            <BuildingsTab
              orgId={orgId}
              projectId={projectId}
              buildings={buildings.data}
              archived={archived}
            />
          )}
        </div>
      </div>

      <UnitDrawer
        projectId={projectId}
        unitId={unitId}
        archived={archived}
        onClose={() => setUnitId(null)}
      />
      <ProjectFormDialog open={editing} project={p} onClose={() => setEditing(false)} />
      <ConfirmationDialog
        open={archiving}
        onOpenChange={setArchiving}
        tone="danger"
        title={`Archive ${p.name}?`}
        description="It disappears from lists and becomes read-only, and no longer counts towards your plan’s project limit. Projects with bookings cannot be archived."
        confirmLabel="Archive project"
        onConfirm={async () => {
          try {
            await archiveMutation.mutateAsync(p.id);
            toast.success('Project archived');
            router.push(workspaceHref(slug, '/projects'));
          } catch (e) {
            toast.error(errorText(e, 'Could not archive the project.'));
            throw e;
          }
        }}
      />
    </div>
  );
}
