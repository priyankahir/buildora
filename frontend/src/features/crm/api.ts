'use client';

import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import {
  normalizePhone,
  optionalEmailString,
  type CursorPageMeta,
  type CustomerDto,
  type CustomerInput,
  type DuplicateMatchesDto,
  type FollowUpCompleteInput,
  type FollowUpDto,
  type FollowUpInput,
  type FollowUpStatus,
  type LeadActivityDto,
  type LeadActivityInput,
  type LeadAssignInput,
  type LeadDto,
  type LeadFollowUpFilter,
  type LeadInput,
  type LeadSourceDto,
  type LeadSourceInput,
  type LeadStatus,
  type LeadStatusInput,
  type LeadSummaryDto,
  type LeadUpdateInput,
  type MemberRefDto,
  type SiteVisitDto,
  type SiteVisitInput,
  type SiteVisitStatus,
  type SiteVisitUpdateInput,
} from '@buildora/shared';
import { apiData, apiRequest } from '@/lib/api-client';
import { tenantKeys, useApiMutation, type Invalidation } from '@/lib/query';
import { isStaleError } from './errors';
import { useDebouncedValue } from './time';

const CRM = '/organization/crm';

type Page<T> = { data: T[]; meta: CursorPageMeta };

/**
 * Query keys. Every key starts with ['org', orgId] so switching organizations drops them
 * all. Everything a lead change can affect (lists, pipeline numbers, the lead, its
 * timeline, follow-ups and visits) lives under ['org', orgId, 'crm', 'work'], so one
 * invalidation after a change refreshes exactly that and nothing else.
 */
const work = (orgId: string) => [...tenantKeys.crm(orgId), 'work'] as const;
const lead = (orgId: string, leadId: string) => [...work(orgId), 'lead', leadId] as const;

export const crmKeys = {
  all: tenantKeys.crm,
  sources: (orgId: string) => [...tenantKeys.crm(orgId), 'lead-sources'] as const,
  assignable: (orgId: string, projectId: string | null) =>
    [...tenantKeys.crm(orgId), 'assignable-members', projectId ?? 'organization'] as const,
  duplicatesAll: (orgId: string) => [...tenantKeys.crm(orgId), 'duplicates'] as const,
  duplicates: (orgId: string, query: object) =>
    [...tenantKeys.crm(orgId), 'duplicates', query] as const,
  customerSearchAll: (orgId: string) => [...tenantKeys.crm(orgId), 'customer-search'] as const,
  customerSearch: (orgId: string, q: string) =>
    [...tenantKeys.crm(orgId), 'customer-search', q] as const,
  work,
  leads: (orgId: string, filters: object) => [...work(orgId), 'leads', filters] as const,
  summary: (orgId: string, projectId: string | null) =>
    [...work(orgId), 'summary', projectId ?? 'all'] as const,
  lead,
  activities: (orgId: string, leadId: string) => [...lead(orgId, leadId), 'activities'] as const,
  leadFollowUps: (orgId: string, leadId: string) => [...lead(orgId, leadId), 'follow-ups'] as const,
  leadSiteVisits: (orgId: string, leadId: string) =>
    [...lead(orgId, leadId), 'site-visits'] as const,
  followUps: (orgId: string, filters: object) => [...work(orgId), 'follow-ups', filters] as const,
  siteVisits: (orgId: string, filters: object) => [...work(orgId), 'site-visits', filters] as const,
};

const nextCursor = (last: { meta: CursorPageMeta }) =>
  last.meta.hasMore && last.meta.nextCursor ? last.meta.nextCursor : undefined;

// ─── Lead sources ────────────────────────────────────────────────────────────────

/** Every source of the organization (active and inactive), in display order. */
export function useLeadSources(orgId: string) {
  return useQuery({
    queryKey: crmKeys.sources(orgId),
    queryFn: () => apiData<LeadSourceDto[]>(`${CRM}/lead-sources`, { organizationId: orgId }),
    staleTime: 5 * 60_000,
  });
}

function useSourceMutation<TVars>(
  orgId: string,
  mutationFn: (vars: TVars) => Promise<LeadSourceDto>,
) {
  return useApiMutation({
    mutationFn,
    invalidates: [crmKeys.sources(orgId)],
    // Leads show their source's name.
    alsoInvalidates: [crmKeys.work(orgId)],
  });
}

export function useCreateLeadSource(orgId: string) {
  return useSourceMutation(orgId, (input: LeadSourceInput) =>
    apiData<LeadSourceDto>(`${CRM}/lead-sources`, {
      method: 'POST',
      body: input,
      organizationId: orgId,
    }),
  );
}

/**
 * Several source changes in one go (reordering renumbers the rows that moved). Saved one
 * after another; the list is refreshed afterwards even if one fails part-way.
 */
export function useSaveLeadSources(orgId: string) {
  return useApiMutation({
    mutationFn: async (changes: { sourceId: string; input: LeadSourceInput }[]) => {
      for (const change of changes) {
        await apiData<LeadSourceDto>(`${CRM}/lead-sources/${change.sourceId}`, {
          method: 'PUT',
          body: change.input,
          organizationId: orgId,
        });
      }
    },
    onSettled: async (_data, _error, _vars, _result, context) => {
      void context.client.invalidateQueries({ queryKey: crmKeys.work(orgId) });
      await context.client.invalidateQueries({ queryKey: crmKeys.sources(orgId) });
    },
  });
}

export function useUpdateLeadSource(orgId: string) {
  return useSourceMutation(orgId, (vars: { sourceId: string; input: LeadSourceInput }) =>
    apiData<LeadSourceDto>(`${CRM}/lead-sources/${vars.sourceId}`, {
      method: 'PUT',
      body: vars.input,
      organizationId: orgId,
    }),
  );
}

// ─── Leads ───────────────────────────────────────────────────────────────────────

export interface LeadFilters {
  q?: string | undefined;
  status?: LeadStatus[] | undefined;
  projectId?: string | undefined;
  sourceId?: string | undefined;
  /** A member id, "me" or "unassigned". */
  assignee?: string | undefined;
  followUp?: LeadFollowUpFilter | undefined;
}

export const LEADS_PAGE_SIZE = 25;

/** Leads matching the filters, newest first, one server page at a time ("Load more"). */
export function useLeads(orgId: string, filters: LeadFilters, enabled = true) {
  return useInfiniteQuery({
    queryKey: crmKeys.leads(orgId, filters),
    queryFn: ({ pageParam, signal }) =>
      apiRequest<Page<LeadDto>>(`${CRM}/leads`, {
        organizationId: orgId,
        signal,
        query: {
          pageSize: LEADS_PAGE_SIZE,
          cursor: pageParam,
          q: filters.q || undefined,
          status: filters.status?.length ? filters.status.join(',') : undefined,
          projectId: filters.projectId,
          sourceId: filters.sourceId,
          assignee: filters.assignee,
          followUp: filters.followUp,
        },
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: nextCursor,
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useLeadSummary(orgId: string, projectId: string | null, enabled = true) {
  return useQuery({
    queryKey: crmKeys.summary(orgId, projectId),
    queryFn: () =>
      apiData<LeadSummaryDto>(`${CRM}/leads/summary`, {
        organizationId: orgId,
        query: { projectId: projectId ?? undefined },
      }),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useLead(orgId: string, leadId: string) {
  return useQuery({
    queryKey: crmKeys.lead(orgId, leadId),
    queryFn: () => apiData<LeadDto>(`${CRM}/leads/${leadId}`, { organizationId: orgId }),
  });
}

/**
 * After a lead (or its follow-ups/visits) changes: refresh everything under "work".
 * `refetch: 'none'` only marks it stale — used after a delete, while the screen that
 * showed the deleted lead is still mounted and must not refetch it.
 */
function useWorkMutation<TVars, TResult>(
  orgId: string,
  mutationFn: (vars: TVars) => Promise<TResult>,
  options: { refetch?: 'active' | 'none'; alsoInvalidates?: readonly Invalidation[] } = {},
) {
  return useApiMutation({
    mutationFn,
    invalidates: [{ queryKey: crmKeys.work(orgId), refetchType: options.refetch ?? 'active' }],
    alsoInvalidates: options.alsoInvalidates ?? [],
    onError: (error, _vars, _result, context) => {
      // Someone else changed or removed it: load the current version.
      if (isStaleError(error))
        void context.client.invalidateQueries({ queryKey: crmKeys.work(orgId) });
    },
  });
}

const alsoDuplicates = (orgId: string) => [crmKeys.duplicatesAll(orgId)];

export function useCreateLead(orgId: string) {
  return useWorkMutation(
    orgId,
    (input: LeadInput) =>
      apiData<LeadDto>(`${CRM}/leads`, { method: 'POST', body: input, organizationId: orgId }),
    { alsoInvalidates: alsoDuplicates(orgId) },
  );
}

export function useUpdateLead(orgId: string) {
  return useWorkMutation(
    orgId,
    (vars: { leadId: string; input: LeadUpdateInput }) =>
      apiData<LeadDto>(`${CRM}/leads/${vars.leadId}`, {
        method: 'PUT',
        body: vars.input,
        organizationId: orgId,
      }),
    { alsoInvalidates: alsoDuplicates(orgId) },
  );
}

export function useChangeLeadStatus(orgId: string) {
  return useWorkMutation(orgId, (vars: { leadId: string; input: LeadStatusInput }) =>
    apiData<LeadDto>(`${CRM}/leads/${vars.leadId}/status`, {
      method: 'POST',
      body: vars.input,
      organizationId: orgId,
    }),
  );
}

export function useAssignLead(orgId: string) {
  return useWorkMutation(orgId, (vars: { leadId: string; input: LeadAssignInput }) =>
    apiData<LeadDto>(`${CRM}/leads/${vars.leadId}/assign`, {
      method: 'POST',
      body: vars.input,
      organizationId: orgId,
    }),
  );
}

export function useDeleteLead(orgId: string) {
  return useWorkMutation(
    orgId,
    (leadId: string) =>
      apiRequest<void>(`${CRM}/leads/${leadId}`, { method: 'DELETE', organizationId: orgId }),
    { refetch: 'none', alsoInvalidates: alsoDuplicates(orgId) },
  );
}

/** Body of POST /leads/:id/convert: a new customer, or link an existing one. */
export type ConvertLeadBody =
  | { mode: 'new'; customer: CustomerInput; version: number }
  | { mode: 'existing'; customerId: string; version: number };

export function useConvertLead(orgId: string) {
  return useWorkMutation(
    orgId,
    (vars: { leadId: string; body: ConvertLeadBody }) =>
      apiData<LeadDto>(`${CRM}/leads/${vars.leadId}/convert`, {
        method: 'POST',
        body: vars.body,
        organizationId: orgId,
      }),
    {
      alsoInvalidates: [
        tenantKeys.customers(orgId),
        crmKeys.duplicatesAll(orgId),
        crmKeys.customerSearchAll(orgId),
      ],
    },
  );
}

// ─── Timeline ────────────────────────────────────────────────────────────────────

const ACTIVITIES_PAGE_SIZE = 20;

export function useLeadActivities(orgId: string, leadId: string, enabled = true) {
  return useInfiniteQuery({
    queryKey: crmKeys.activities(orgId, leadId),
    queryFn: ({ pageParam }) =>
      apiRequest<Page<LeadActivityDto>>(`${CRM}/leads/${leadId}/activities`, {
        organizationId: orgId,
        query: { pageSize: ACTIVITIES_PAGE_SIZE, cursor: pageParam },
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: nextCursor,
    enabled,
  });
}

export function useLogActivity(orgId: string) {
  return useWorkMutation(orgId, (vars: { leadId: string; input: LeadActivityInput }) =>
    apiData<LeadActivityDto>(`${CRM}/leads/${vars.leadId}/activities`, {
      method: 'POST',
      body: vars.input,
      organizationId: orgId,
    }),
  );
}

export function useDeleteActivity(orgId: string) {
  return useWorkMutation(orgId, (vars: { leadId: string; activityId: string }) =>
    apiRequest<void>(`${CRM}/leads/${vars.leadId}/activities/${vars.activityId}`, {
      method: 'DELETE',
      organizationId: orgId,
    }),
  );
}

// ─── Follow-ups ──────────────────────────────────────────────────────────────────

export function useLeadFollowUps(orgId: string, leadId: string, enabled = true) {
  return useQuery({
    queryKey: crmKeys.leadFollowUps(orgId, leadId),
    queryFn: () =>
      apiData<FollowUpDto[]>(`${CRM}/leads/${leadId}/follow-ups`, { organizationId: orgId }),
    enabled,
  });
}

export interface FollowUpFilters {
  scope: 'mine' | 'all';
  status: FollowUpStatus;
  due?: 'overdue' | 'today' | 'upcoming' | undefined;
}

export function useFollowUps(orgId: string, filters: FollowUpFilters, enabled = true) {
  return useInfiniteQuery({
    queryKey: crmKeys.followUps(orgId, filters),
    queryFn: ({ pageParam, signal }) =>
      apiRequest<Page<FollowUpDto>>(`${CRM}/follow-ups`, {
        organizationId: orgId,
        signal,
        query: {
          pageSize: 25,
          cursor: pageParam,
          scope: filters.scope,
          status: filters.status,
          due: filters.due,
        },
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: nextCursor,
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useScheduleFollowUp(orgId: string) {
  return useWorkMutation(orgId, (vars: { leadId: string; input: FollowUpInput }) =>
    apiData<FollowUpDto>(`${CRM}/leads/${vars.leadId}/follow-ups`, {
      method: 'POST',
      body: vars.input,
      organizationId: orgId,
    }),
  );
}

export function useCompleteFollowUp(orgId: string) {
  return useWorkMutation(orgId, (vars: { followUpId: string; input: FollowUpCompleteInput }) =>
    apiData<FollowUpDto>(`${CRM}/follow-ups/${vars.followUpId}/complete`, {
      method: 'POST',
      body: vars.input,
      organizationId: orgId,
    }),
  );
}

// ─── Site visits ─────────────────────────────────────────────────────────────────

export function useLeadSiteVisits(orgId: string, leadId: string, enabled = true) {
  return useQuery({
    queryKey: crmKeys.leadSiteVisits(orgId, leadId),
    queryFn: () =>
      apiData<SiteVisitDto[]>(`${CRM}/leads/${leadId}/site-visits`, { organizationId: orgId }),
    enabled,
  });
}

export interface SiteVisitFilters {
  projectId?: string | undefined;
  status?: SiteVisitStatus[] | undefined;
  /** Only visits from now on. */
  upcoming: boolean;
}

export function useSiteVisits(orgId: string, filters: SiteVisitFilters, enabled = true) {
  return useInfiniteQuery({
    queryKey: crmKeys.siteVisits(orgId, filters),
    queryFn: ({ pageParam, signal }) =>
      apiRequest<Page<SiteVisitDto>>(`${CRM}/site-visits`, {
        organizationId: orgId,
        signal,
        query: {
          pageSize: 25,
          cursor: pageParam,
          projectId: filters.projectId,
          status: filters.status?.length ? filters.status.join(',') : undefined,
          upcoming: filters.upcoming ? 'true' : undefined,
        },
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: nextCursor,
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useScheduleSiteVisit(orgId: string) {
  return useWorkMutation(orgId, (vars: { leadId: string; input: SiteVisitInput }) =>
    apiData<SiteVisitDto>(`${CRM}/leads/${vars.leadId}/site-visits`, {
      method: 'POST',
      body: vars.input,
      organizationId: orgId,
    }),
  );
}

export function useUpdateSiteVisit(orgId: string) {
  return useWorkMutation(orgId, (vars: { siteVisitId: string; input: SiteVisitUpdateInput }) =>
    apiData<SiteVisitDto>(`${CRM}/site-visits/${vars.siteVisitId}`, {
      method: 'PUT',
      body: vars.input,
      organizationId: orgId,
    }),
  );
}

// ─── Look-ups ────────────────────────────────────────────────────────────────────

/**
 * Members a lead (in this project) can be assigned to: active members who can see it.
 * Only call when the member may assign or create leads — the API refuses others.
 */
export function useAssignableMembers(orgId: string, projectId: string | null, enabled = true) {
  return useQuery({
    queryKey: crmKeys.assignable(orgId, projectId),
    queryFn: () =>
      apiData<MemberRefDto[]>(`${CRM}/assignable-members`, {
        organizationId: orgId,
        query: { projectId: projectId ?? undefined },
      }),
    staleTime: 60_000,
    enabled,
  });
}

const looksLikeEmail = (value: string) => optionalEmailString().isValidSync(value);

/**
 * Live duplicate check while typing a phone number or email: waits until typing pauses,
 * then asks the API for leads/customers with the same (normalised) contact details.
 * Never blocks saving — it only informs.
 */
export function useDuplicateCheck(
  orgId: string,
  input: { phone?: string | null; email?: string | null },
  options: { excludeLeadId?: string; enabled?: boolean } = {},
) {
  const phone = useDebouncedValue((input.phone ?? '').trim(), 400);
  const email = useDebouncedValue((input.email ?? '').trim(), 400);
  const phoneOk = phone !== '' && normalizePhone(phone) !== null;
  const emailOk = email !== '' && looksLikeEmail(email);
  const query = {
    phone: phoneOk ? phone : undefined,
    email: emailOk ? email : undefined,
    excludeLeadId: options.excludeLeadId,
  };
  return useQuery({
    queryKey: crmKeys.duplicates(orgId, query),
    queryFn: ({ signal }) =>
      apiData<DuplicateMatchesDto>(`${CRM}/duplicates`, { organizationId: orgId, query, signal }),
    enabled: (options.enabled ?? true) && (phoneOk || emailOk),
    staleTime: 30_000,
  });
}

/** Customers matching a search (name, code, phone, email), for linking a lead. */
export function useCustomerSearch(orgId: string, q: string, enabled = true) {
  return useQuery({
    queryKey: crmKeys.customerSearch(orgId, q),
    queryFn: ({ signal }) =>
      apiRequest<Page<CustomerDto>>('/organization/customers', {
        organizationId: orgId,
        signal,
        query: { q: q || undefined, pageSize: 10 },
      }),
    placeholderData: keepPreviousData,
    enabled,
  });
}
