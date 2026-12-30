'use client';

import { queryOptions, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import type {
  AuditLogDto,
  AuditLogQuery,
  CreateInvitationInput,
  CreateOrganizationInput,
  CursorPageMeta,
  InvitationDto,
  MemberDto,
  MyOrganizationDto,
  OrganizationContextDto,
  OrganizationDto,
  OrganizationSettingsDto,
  RoleDto,
  RoleInput,
} from '@buildora/shared';
import { apiData, apiRequest } from '@/lib/api-client';
import { tenantKeys, useApiMutation } from '@/lib/query';

/**
 * Query keys for tenant data always start with ['org', organizationId] so switching
 * organizations can never show cached data from the previous one
 * (docs/ARCHITECTURE.md §5).
 */
export const orgKeys = {
  mine: ['my-organizations'] as const,
  all: tenantKeys.all,
  context: (orgId: string) => [...tenantKeys.all(orgId), 'context'] as const,
  members: (orgId: string, cursor?: string) =>
    [...tenantKeys.all(orgId), 'members', cursor ?? 'first'] as const,
  allMembers: (orgId: string) => [...tenantKeys.all(orgId), 'members', 'all'] as const,
  roles: (orgId: string) => [...tenantKeys.all(orgId), 'roles'] as const,
  invitations: (orgId: string) => [...tenantKeys.all(orgId), 'invitations'] as const,
  auditLogs: (orgId: string, filters: object) => [...tenantKeys.auditLogs(orgId), filters] as const,
};

/** The signed-in user's organizations (shared by the hook and the sign-in redirect). */
export const myOrganizationsQuery = () =>
  queryOptions({
    queryKey: orgKeys.mine,
    queryFn: () => apiData<MyOrganizationDto[]>('/me/organizations'),
  });

export function useMyOrganizations(enabled = true) {
  return useQuery({ ...myOrganizationsQuery(), enabled });
}

export function useOrganizationContext(organizationId: string | undefined) {
  return useQuery({
    queryKey: orgKeys.context(organizationId ?? 'none'),
    queryFn: () =>
      apiData<OrganizationContextDto>(`/me/organizations/${organizationId ?? ''}/context`),
    enabled: Boolean(organizationId),
  });
}

export function useCreateOrganization() {
  return useApiMutation({
    mutationFn: (input: CreateOrganizationInput) =>
      apiData<OrganizationDto>('/organizations', { method: 'POST', body: input }),
    invalidates: [orgKeys.mine],
  });
}

/**
 * "Try with sample data": a separate demo organization owned by the user (201 new,
 * 200 when they already have one open).
 */
export function useCreateSampleOrganization() {
  return useApiMutation({
    mutationFn: () => apiData<MyOrganizationDto>('/organizations/sample', { method: 'POST' }),
    invalidates: [orgKeys.mine],
  });
}

/** Close the current sample organization (hidden and read-only afterwards; nothing deleted). */
export function useCloseSampleOrganization(organizationId: string) {
  return useApiMutation({
    mutationFn: () =>
      apiRequest<void>('/organization/sample/close', { method: 'POST', organizationId }),
    onSuccess: (_data, _vars, queryClient) => {
      queryClient.removeQueries({ queryKey: orgKeys.all(organizationId) });
    },
    invalidates: [orgKeys.mine],
  });
}

export function useRememberOrganization() {
  return useApiMutation({
    mutationFn: (organizationId: string) =>
      apiRequest<void>('/me/last-organization', { method: 'PUT', body: { organizationId } }),
  });
}

export function useMembers(organizationId: string, cursor?: string) {
  return useQuery({
    queryKey: orgKeys.members(organizationId, cursor),
    queryFn: () =>
      apiRequest<{ data: MemberDto[]; meta: CursorPageMeta }>('/organization/members', {
        organizationId,
        query: { pageSize: 50, cursor },
      }),
    placeholderData: (previous) => previous,
  });
}

/** Largest page the API accepts (MAX_PAGE_SIZE in @buildora/shared). */
const MEMBERS_PAGE_SIZE = 100;
/** Safety stop: 50 pages × 100 = 5,000 members, far beyond a real organization. */
const MEMBERS_MAX_PAGES = 50;

/**
 * Every member of the organization (follows the cursor until the last page), for
 * screens that search, sort and paginate the full list in the browser. Member
 * lists are small (tens to a few hundred people), so this is cheaper and simpler
 * than a server round-trip per sort or page.
 */
export function useAllMembers(organizationId: string, enabled = true) {
  return useQuery({
    queryKey: orgKeys.allMembers(organizationId),
    queryFn: async () => {
      const all: MemberDto[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < MEMBERS_MAX_PAGES; page++) {
        const res = await apiRequest<{ data: MemberDto[]; meta: CursorPageMeta }>(
          '/organization/members',
          { organizationId, query: { pageSize: MEMBERS_PAGE_SIZE, cursor } },
        );
        all.push(...res.data);
        if (!res.meta.hasMore || !res.meta.nextCursor) break;
        cursor = res.meta.nextCursor;
      }
      return all;
    },
    enabled,
  });
}

export function useRoles(organizationId: string) {
  return useQuery({
    queryKey: orgKeys.roles(organizationId),
    queryFn: () => apiData<RoleDto[]>('/organization/roles', { organizationId }),
  });
}

export function useInvitations(organizationId: string, enabled: boolean) {
  return useQuery({
    queryKey: orgKeys.invitations(organizationId),
    queryFn: () => apiData<InvitationDto[]>('/organization/invitations', { organizationId }),
    enabled,
  });
}

/** Member, role and security changes can change what anyone sees: refresh the whole org. */
function useOrgMutation<TVars, TData>(
  organizationId: string,
  mutationFn: (vars: TVars) => Promise<TData>,
) {
  return useApiMutation({ mutationFn, invalidates: [orgKeys.all(organizationId)] });
}

export function useInviteMember(organizationId: string) {
  return useOrgMutation(organizationId, (input: CreateInvitationInput) =>
    apiData<InvitationDto>('/organization/invitations', {
      method: 'POST',
      body: input,
      organizationId,
    }),
  );
}

export function useRevokeInvitation(organizationId: string) {
  return useOrgMutation(organizationId, (invitationId: string) =>
    apiRequest<void>(`/organization/invitations/${invitationId}`, {
      method: 'DELETE',
      organizationId,
    }),
  );
}

export function useSetMemberStatus(organizationId: string) {
  return useOrgMutation(
    organizationId,
    (vars: { memberId: string; status: 'ACTIVE' | 'SUSPENDED' }) =>
      apiRequest<void>(`/organization/members/${vars.memberId}`, {
        method: 'PATCH',
        body: { status: vars.status },
        organizationId,
      }),
  );
}

export function useSetMemberRoles(organizationId: string) {
  return useOrgMutation(organizationId, (vars: { memberId: string; roleIds: string[] }) =>
    apiRequest<void>(`/organization/members/${vars.memberId}/roles`, {
      method: 'PUT',
      body: { roleIds: vars.roleIds },
      organizationId,
    }),
  );
}

export function useRemoveMember(organizationId: string) {
  return useOrgMutation(organizationId, (memberId: string) =>
    apiRequest<void>(`/organization/members/${memberId}`, { method: 'DELETE', organizationId }),
  );
}

export function useCreateRole(organizationId: string) {
  return useOrgMutation(organizationId, (input: RoleInput) =>
    apiData<RoleDto>('/organization/roles', { method: 'POST', body: input, organizationId }),
  );
}

export function useUpdateRole(organizationId: string) {
  return useOrgMutation(organizationId, (vars: { roleId: string; input: RoleInput }) =>
    apiData<RoleDto>(`/organization/roles/${vars.roleId}`, {
      method: 'PUT',
      body: vars.input,
      organizationId,
    }),
  );
}

export function useDeleteRole(organizationId: string) {
  return useOrgMutation(organizationId, (roleId: string) =>
    apiRequest<void>(`/organization/roles/${roleId}`, { method: 'DELETE', organizationId }),
  );
}

export type AuditLogFilters = Pick<AuditLogQuery, 'action' | 'entityType'>;

/**
 * Audit log, newest first, loaded page by page (cursor). Each loaded page is kept,
 * so the screen can page back without refetching. The page size is part of the key.
 */
export function useAuditLogs(
  organizationId: string,
  filters: AuditLogFilters,
  enabled: boolean,
  pageSize = 25,
) {
  return useInfiniteQuery({
    queryKey: orgKeys.auditLogs(organizationId, { ...filters, pageSize }),
    queryFn: ({ pageParam }) =>
      apiRequest<{ data: AuditLogDto[]; meta: CursorPageMeta }>('/organization/audit-logs', {
        organizationId,
        query: { pageSize, cursor: pageParam, ...filters },
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.meta.nextCursor ?? undefined,
    enabled,
  });
}

export function useUpdateSecuritySettings(organizationId: string) {
  return useOrgMutation(organizationId, (input: { requireMfa: boolean }) =>
    apiData<OrganizationSettingsDto>('/organization/security', {
      method: 'PUT',
      body: input,
      organizationId,
    }),
  );
}

/** Roles a member holds only inside one project (empty list = no access to it). */
export function useSetProjectRoles(organizationId: string) {
  return useOrgMutation(
    organizationId,
    (vars: { memberId: string; projectId: string; roleIds: string[] }) =>
      apiRequest<void>(`/organization/members/${vars.memberId}/project-roles`, {
        method: 'PUT',
        body: { projectId: vars.projectId, roleIds: vars.roleIds },
        organizationId,
      }),
  );
}
