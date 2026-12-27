'use client';

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  normalizeEmail,
  normalizePhone,
  type CursorPageMeta,
  type CustomerDetailDto,
  type CustomerDto,
  type CustomerInput,
  type CustomerKycDto,
  type CustomerKycRevealDto,
  type CustomerUpdateInput,
  type DuplicateCustomerMatchDto,
  type KycDecisionInput,
  type KycInput,
  type KycStatus,
} from '@buildora/shared';
import { apiData, apiRequest } from '@/lib/api-client';

const BASE = '/organization/customers';

/** Every key starts with ['org', orgId] so switching organizations drops them all. */
export const customerKeys = {
  all: (orgId: string) => ['org', orgId, 'customers'] as const,
  list: (orgId: string, filters: object) => ['org', orgId, 'customers', 'list', filters] as const,
  detail: (orgId: string, customerId: string) =>
    ['org', orgId, 'customers', 'detail', customerId] as const,
  duplicates: (orgId: string, params: object) =>
    ['org', orgId, 'customers', 'duplicates', params] as const,
};

/** Audit entries are written by every customer change (and by each PAN reveal). */
const auditLogsPrefix = (orgId: string) => ['org', orgId, 'audit-logs'] as const;

export interface CustomerFilters {
  /** Name, customer code, phone or email (sent only from 2 characters). */
  q?: string | undefined;
  kycStatus?: KycStatus[] | undefined;
  includeArchived?: boolean | undefined;
}

export type CustomerPage = { data: CustomerDto[]; meta: CursorPageMeta };

/**
 * Customers, newest first, loaded page by page (cursor). Loaded pages are kept so the
 * table can page back without refetching. Page size is part of the key.
 */
export function useCustomers(
  orgId: string,
  filters: CustomerFilters,
  pageSize: number,
  enabled = true,
) {
  return useInfiniteQuery({
    queryKey: customerKeys.list(orgId, { ...filters, pageSize }),
    queryFn: ({ pageParam, signal }) =>
      apiRequest<CustomerPage>(BASE, {
        organizationId: orgId,
        signal,
        query: {
          pageSize,
          cursor: pageParam,
          q: filters.q || undefined,
          kycStatus: filters.kycStatus?.length ? filters.kycStatus.join(',') : undefined,
          includeArchived: filters.includeArchived ? 'true' : undefined,
        },
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) =>
      last.meta.hasMore ? (last.meta.nextCursor ?? undefined) : undefined,
    // Keep showing the previous result while a new search/filter loads (no skeleton flash).
    placeholderData: (previous) => previous,
    enabled,
  });
}

/** One customer with masked KYC and linked leads. */
export function useCustomer(orgId: string, customerId: string, enabled = true) {
  return useQuery({
    queryKey: customerKeys.detail(orgId, customerId),
    queryFn: ({ signal }) =>
      apiData<CustomerDetailDto>(`${BASE}/${customerId}`, { organizationId: orgId, signal }),
    enabled,
  });
}

export interface DuplicateCheck {
  phone?: string | undefined;
  email?: string | undefined;
  excludeCustomerId?: string | undefined;
}

/** A plausible, complete email (the server does the real normalisation). */
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * Existing customers with the same phone (normalised) or email. Advisory only: it never
 * blocks saving. Runs only once a value looks complete, so typing does not spam the API.
 */
export function useCustomerDuplicates(orgId: string, check: DuplicateCheck, enabled = true) {
  // Same limits as the API's duplicate query (phone ≤ 20, email ≤ 254 characters).
  const rawPhone = check.phone?.trim() ?? '';
  const rawEmail = check.email?.trim() ?? '';
  const phone = rawPhone.length <= 20 && normalizePhone(rawPhone) ? rawPhone : undefined;
  const email = rawEmail.length <= 254 && EMAIL_SHAPE.test(rawEmail) ? rawEmail : undefined;
  // Key on the normalised values: "98123 45678" and "+91 9812345678" share one entry.
  const key = {
    phone: normalizePhone(phone) ?? null,
    email: normalizeEmail(email) ?? null,
    exclude: check.excludeCustomerId ?? null,
  };
  return useQuery({
    queryKey: customerKeys.duplicates(orgId, key),
    queryFn: ({ signal }) =>
      apiData<DuplicateCustomerMatchDto[]>(`${BASE}/duplicates`, {
        organizationId: orgId,
        signal,
        query: { phone, email, excludeCustomerId: check.excludeCustomerId },
      }),
    enabled: enabled && Boolean(phone || email),
    staleTime: 60_000,
    // Advisory: a failed check simply shows no warning.
    retry: false,
  });
}

/** After any customer change, refresh everything about customers in this org. */
function useCustomerMutation<TVars, TResult>(orgId: string, fn: (vars: TVars) => Promise<TResult>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: customerKeys.all(orgId) }),
        queryClient.invalidateQueries({ queryKey: auditLogsPrefix(orgId) }),
      ]);
    },
  });
}

export function useCreateCustomer(orgId: string) {
  return useCustomerMutation(orgId, (input: CustomerInput) =>
    apiData<CustomerDto>(BASE, { method: 'POST', body: input, organizationId: orgId }),
  );
}

export function useUpdateCustomer(orgId: string) {
  return useCustomerMutation(orgId, (vars: { customerId: string; input: CustomerUpdateInput }) =>
    apiData<CustomerDto>(`${BASE}/${vars.customerId}`, {
      method: 'PUT',
      body: vars.input,
      organizationId: orgId,
    }),
  );
}

export function useArchiveCustomer(orgId: string) {
  return useCustomerMutation(orgId, (customerId: string) =>
    apiRequest<void>(`${BASE}/${customerId}/archive`, { method: 'POST', organizationId: orgId }),
  );
}

/**
 * Record or change PAN / Aadhaar. A key left out keeps the stored value, `null` removes
 * it (never send '' to mean "keep": the API reads an empty string as "remove").
 */
export function useSaveKyc(orgId: string) {
  return useCustomerMutation(orgId, (vars: { customerId: string; input: KycInput }) =>
    apiData<CustomerKycDto>(`${BASE}/${vars.customerId}/kyc`, {
      method: 'PUT',
      body: vars.input,
      organizationId: orgId,
    }),
  );
}

export function useKycDecision(orgId: string) {
  return useCustomerMutation(orgId, (vars: { customerId: string; input: KycDecisionInput }) =>
    apiData<CustomerKycDto>(`${BASE}/${vars.customerId}/kyc/decision`, {
      method: 'POST',
      body: vars.input,
      organizationId: orgId,
    }),
  );
}

/**
 * Audited reveal of the full PAN (customer.kyc.view).
 *
 * The value must never be kept by React Query: it is a mutation (never a cached query),
 * nothing is written to the query cache, and `gcTime: 0` drops the finished mutation as
 * soon as the caller has copied the value into component state and called `reset()`.
 * Never log the result.
 */
export function useRevealPan(orgId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (customerId: string) =>
      apiData<CustomerKycRevealDto>(`${BASE}/${customerId}/kyc/reveal`, {
        method: 'POST',
        organizationId: orgId,
      }),
    gcTime: 0,
    // Each attempt is a recorded view: never repeat it automatically.
    retry: false,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: auditLogsPrefix(orgId) }),
  });
}

/** Reload one customer (after a version conflict or a state change made elsewhere). */
export function useRefreshCustomer(orgId: string) {
  const queryClient = useQueryClient();
  return (customerId: string) =>
    queryClient.invalidateQueries({ queryKey: customerKeys.detail(orgId, customerId) });
}
