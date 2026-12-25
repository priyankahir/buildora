'use client';

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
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

/**
 * Query keys for tenant data always start with ['org', organizationId] so switching
 * organizations can never show cached data from the previous one
 * (docs/ARCHITECTURE.md §5).
 */
export const orgKeys = {
  mine: ['my-organizations'] as const,
  all: (orgId: string) => ['org', orgId] as const,
  context: (orgId: string) => ['org', orgId, 'context'] as const,
  members: (orgId: string, cursor?: string) =>
    ['org', orgId, 'members', cursor ?? 'first'] as const,
  roles: (orgId: string) => ['org', orgId, 'roles'] as const,
  invitations: (orgId: string) => ['org', orgId, 'invitations'] as const,
  auditLogs: (orgId: string, filters: object) => ['org', orgId, 'audit-logs', filters] as const,
};

export function useMyOrganizations(enabled = true) {
  return useQuery({
    queryKey: orgKeys.mine,
    queryFn: () => apiData<MyOrganizationDto[]>('/me/organizations'),
    enabled,
  });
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
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateOrganizationInput) =>
      apiData<OrganizationDto>('/organizations', { method: 'POST', body: input }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: orgKeys.mine }),
  });
}

export function useRememberOrganization() {
  return useMutation({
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

function useOrgMutation<TVars>(organizationId: string, fn: (vars: TVars) => Promise<unknown>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: orgKeys.all(organizationId) }),
  });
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

/** Audit log, newest first, loaded page by page ("Load more"). */
export function useAuditLogs(organizationId: string, filters: AuditLogFilters, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: orgKeys.auditLogs(organizationId, filters),
    queryFn: ({ pageParam }) =>
      apiRequest<{ data: AuditLogDto[]; meta: CursorPageMeta }>('/organization/audit-logs', {
        organizationId,
        query: { pageSize: 25, cursor: pageParam, ...filters },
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
