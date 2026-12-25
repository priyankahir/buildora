'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  BuildingDto,
  BuildingInput,
  BuildingUpdateInput,
  BulkUnitsInput,
  CursorPageMeta,
  InventoryCellDto,
  ProjectDto,
  ProjectInput,
  ProjectUpdateInput,
  UnitCreateInput,
  UnitDto,
  UnitPricingInput,
  UnitStatus,
  UnitStatusInput,
  UnitType,
  UnitUpdateInput,
} from '@buildora/shared';
import { apiData, apiRequest } from '@/lib/api-client';

/** Every key starts with ['org', orgId] so switching organizations drops them all. */
export const projectKeys = {
  all: (orgId: string) => ['org', orgId, 'projects'] as const,
  list: (orgId: string, filters: object) => ['org', orgId, 'projects', 'list', filters] as const,
  detail: (orgId: string, projectId: string) => ['org', orgId, 'projects', projectId] as const,
  buildings: (orgId: string, projectId: string) =>
    ['org', orgId, 'projects', projectId, 'buildings'] as const,
  inventory: (orgId: string, projectId: string, buildingId: string) =>
    ['org', orgId, 'projects', projectId, 'inventory', buildingId] as const,
  units: (orgId: string, projectId: string, filters: object) =>
    ['org', orgId, 'projects', projectId, 'units', filters] as const,
  unit: (orgId: string, projectId: string, unitId: string) =>
    ['org', orgId, 'projects', projectId, 'unit', unitId] as const,
};

export interface ProjectFilters {
  q?: string | undefined;
  status?: string | undefined;
}

export function useProjects(orgId: string, filters: ProjectFilters = {}) {
  return useQuery({
    queryKey: projectKeys.list(orgId, filters),
    queryFn: () =>
      apiRequest<{ data: ProjectDto[]; meta: CursorPageMeta }>('/organization/projects', {
        organizationId: orgId,
        query: { pageSize: 100, q: filters.q || undefined, status: filters.status || undefined },
      }),
    placeholderData: (previous) => previous,
  });
}

export function useProject(orgId: string, projectId: string) {
  return useQuery({
    queryKey: projectKeys.detail(orgId, projectId),
    queryFn: () =>
      apiData<ProjectDto>(`/organization/projects/${projectId}`, { organizationId: orgId }),
  });
}

/** After any project/inventory change, refresh everything about projects in this org. */
function useProjectMutation<TVars, TResult>(orgId: string, fn: (vars: TVars) => Promise<TResult>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: projectKeys.all(orgId) }),
  });
}

export function useCreateProject(orgId: string) {
  return useProjectMutation(orgId, (input: ProjectInput) =>
    apiData<ProjectDto>('/organization/projects', {
      method: 'POST',
      body: input,
      organizationId: orgId,
    }),
  );
}

export function useUpdateProject(orgId: string) {
  return useProjectMutation(orgId, (vars: { projectId: string; input: ProjectUpdateInput }) =>
    apiData<ProjectDto>(`/organization/projects/${vars.projectId}`, {
      method: 'PUT',
      body: vars.input,
      organizationId: orgId,
    }),
  );
}

export function useArchiveProject(orgId: string) {
  return useProjectMutation(orgId, (projectId: string) =>
    apiRequest<void>(`/organization/projects/${projectId}/archive`, {
      method: 'POST',
      organizationId: orgId,
    }),
  );
}

export function useBuildings(orgId: string, projectId: string) {
  return useQuery({
    queryKey: projectKeys.buildings(orgId, projectId),
    queryFn: () =>
      apiData<BuildingDto[]>(`/organization/projects/${projectId}/buildings`, {
        organizationId: orgId,
      }),
  });
}

export function useCreateBuilding(orgId: string, projectId: string) {
  return useProjectMutation(orgId, (input: BuildingInput) =>
    apiData<BuildingDto>(`/organization/projects/${projectId}/buildings`, {
      method: 'POST',
      body: input,
      organizationId: orgId,
    }),
  );
}

export function useUpdateBuilding(orgId: string) {
  return useProjectMutation(orgId, (vars: { buildingId: string; input: BuildingUpdateInput }) =>
    apiRequest<void>(`/organization/buildings/${vars.buildingId}`, {
      method: 'PUT',
      body: vars.input,
      organizationId: orgId,
    }),
  );
}

export function useDeleteBuilding(orgId: string) {
  return useProjectMutation(orgId, (buildingId: string) =>
    apiRequest<void>(`/organization/buildings/${buildingId}`, {
      method: 'DELETE',
      organizationId: orgId,
    }),
  );
}

export function useBuildingInventory(orgId: string, projectId: string, buildingId: string | null) {
  return useQuery({
    queryKey: projectKeys.inventory(orgId, projectId, buildingId ?? 'none'),
    queryFn: () =>
      apiData<InventoryCellDto[]>(`/organization/buildings/${buildingId ?? ''}/inventory`, {
        organizationId: orgId,
      }),
    enabled: Boolean(buildingId),
  });
}

export function useBulkCreateUnits(orgId: string) {
  return useProjectMutation(orgId, (vars: { buildingId: string; input: BulkUnitsInput }) =>
    apiData<{ created: number }>(`/organization/buildings/${vars.buildingId}/units/bulk`, {
      method: 'POST',
      body: vars.input,
      organizationId: orgId,
    }),
  );
}

export interface UnitFilters {
  buildingId?: string | undefined;
  status?: UnitStatus[] | undefined;
  unitType?: UnitType[] | undefined;
  q?: string | undefined;
}

const UNITS_PAGE_SIZE = 100;
/** Safety cap: 50 × 100 = 5,000 units per filtered list. */
const UNITS_MAX_PAGES = 50;

/**
 * All units of a project matching the filters (followed page by page), so the table
 * can sort and paginate the complete list in the browser.
 */
export function useUnits(orgId: string, projectId: string, filters: UnitFilters) {
  return useQuery({
    queryKey: projectKeys.units(orgId, projectId, filters),
    queryFn: async () => {
      const all: UnitDto[] = [];
      let cursor: string | undefined;
      let truncated = true;
      for (let page = 0; page < UNITS_MAX_PAGES; page++) {
        const res = await apiRequest<{ data: UnitDto[]; meta: CursorPageMeta }>(
          '/organization/units',
          {
            organizationId: orgId,
            query: {
              projectId,
              pageSize: UNITS_PAGE_SIZE,
              buildingId: filters.buildingId,
              status: filters.status?.length ? filters.status.join(',') : undefined,
              unitType: filters.unitType?.length ? filters.unitType.join(',') : undefined,
              q: filters.q || undefined,
              cursor,
            },
          },
        );
        all.push(...res.data);
        if (!res.meta.hasMore || !res.meta.nextCursor) {
          truncated = false;
          break;
        }
        cursor = res.meta.nextCursor;
      }
      return { units: all, truncated };
    },
    placeholderData: (previous) => previous,
  });
}

export function useUnit(orgId: string, projectId: string, unitId: string | null) {
  return useQuery({
    queryKey: projectKeys.unit(orgId, projectId, unitId ?? 'none'),
    queryFn: () =>
      apiData<UnitDto>(`/organization/units/${unitId ?? ''}`, { organizationId: orgId }),
    enabled: Boolean(unitId),
  });
}

export function useCreateUnit(orgId: string) {
  return useProjectMutation(orgId, (input: UnitCreateInput) =>
    apiData<UnitDto>('/organization/units', { method: 'POST', body: input, organizationId: orgId }),
  );
}

export function useUpdateUnit(orgId: string) {
  return useProjectMutation(orgId, (vars: { unitId: string; input: UnitUpdateInput }) =>
    apiData<UnitDto>(`/organization/units/${vars.unitId}`, {
      method: 'PUT',
      body: vars.input,
      organizationId: orgId,
    }),
  );
}

export function useUnitPricing(orgId: string) {
  return useProjectMutation(orgId, (vars: { unitId: string; input: UnitPricingInput }) =>
    apiData<UnitDto>(`/organization/units/${vars.unitId}/pricing`, {
      method: 'PUT',
      body: vars.input,
      organizationId: orgId,
    }),
  );
}

export function useUnitStatus(orgId: string) {
  return useProjectMutation(orgId, (vars: { unitId: string; input: UnitStatusInput }) =>
    apiData<UnitDto>(`/organization/units/${vars.unitId}/status`, {
      method: 'POST',
      body: vars.input,
      organizationId: orgId,
    }),
  );
}

export function useDeleteUnit(orgId: string) {
  return useProjectMutation(orgId, (unitId: string) =>
    apiRequest<void>(`/organization/units/${unitId}`, { method: 'DELETE', organizationId: orgId }),
  );
}
