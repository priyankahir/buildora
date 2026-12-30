'use client';

import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CursorPageMeta,
  VendorBankAccountDto,
  VendorBankAccountInput,
  VendorBankCancelInput,
  VendorBankDecisionInput,
  VendorBankRevealDto,
  VendorDetailDto,
  VendorDto,
  VendorInput,
  VendorKind,
  VendorUpdateInput,
} from '@buildora/shared';
import { apiData, apiRequest } from '@/lib/api-client';
import { tenantKeys, useApiMutation } from '@/lib/query';

const BASE = '/organization/vendors';

/** Every key starts with ['org', orgId] so switching organizations drops them all. */
export const vendorKeys = {
  all: tenantKeys.vendors,
  list: (orgId: string, filters: object) =>
    [...tenantKeys.vendors(orgId), 'list', filters] as const,
  detail: (orgId: string, vendorId: string) =>
    [...tenantKeys.vendors(orgId), 'detail', vendorId] as const,
};

export interface VendorFilters {
  /** Name, code, GSTIN, contact or category (sent only from 2 characters). */
  q?: string | undefined;
  kind?: VendorKind | undefined;
  bankPending?: boolean | undefined;
  includeArchived?: boolean | undefined;
}

export type VendorPage = { data: VendorDto[]; meta: CursorPageMeta };

/** Vendors, newest first, page by page (cursor). Page size is part of the key. */
export function useVendors(
  orgId: string,
  filters: VendorFilters,
  pageSize: number,
  enabled = true,
) {
  return useInfiniteQuery({
    queryKey: vendorKeys.list(orgId, { ...filters, pageSize }),
    queryFn: ({ pageParam, signal }) =>
      apiRequest<VendorPage>(BASE, {
        organizationId: orgId,
        signal,
        query: {
          pageSize,
          cursor: pageParam,
          q: filters.q || undefined,
          kind: filters.kind,
          bankPending: filters.bankPending ? 'true' : undefined,
          includeArchived: filters.includeArchived ? 'true' : undefined,
        },
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) =>
      last.meta.hasMore ? (last.meta.nextCursor ?? undefined) : undefined,
    placeholderData: (previous) => previous,
    enabled,
  });
}

/** One vendor with its bank account history (masked). */
export function useVendor(orgId: string, vendorId: string, enabled = true) {
  return useQuery({
    queryKey: vendorKeys.detail(orgId, vendorId),
    queryFn: ({ signal }) =>
      apiData<VendorDetailDto>(`${BASE}/${vendorId}`, { organizationId: orgId, signal }),
    enabled,
  });
}

/** After any vendor change, refresh everything about vendors (and the audit log). */
function useVendorMutation<TVars, TResult>(
  orgId: string,
  mutationFn: (vars: TVars) => Promise<TResult>,
) {
  return useApiMutation({
    mutationFn,
    invalidates: [vendorKeys.all(orgId), tenantKeys.auditLogs(orgId)],
  });
}

export function useCreateVendor(orgId: string) {
  return useVendorMutation(orgId, (input: VendorInput) =>
    apiData<VendorDto>(BASE, { method: 'POST', body: input, organizationId: orgId }),
  );
}

export function useUpdateVendor(orgId: string) {
  return useVendorMutation(orgId, (vars: { vendorId: string; input: VendorUpdateInput }) =>
    apiData<VendorDto>(`${BASE}/${vars.vendorId}`, {
      method: 'PUT',
      body: vars.input,
      organizationId: orgId,
    }),
  );
}

export function useArchiveVendor(orgId: string) {
  return useVendorMutation(orgId, (vendorId: string) =>
    apiRequest<void>(`${BASE}/${vendorId}/archive`, { method: 'POST', organizationId: orgId }),
  );
}

/** Enter a new or changed bank account: it waits for someone else's approval. */
export function useRequestBankAccount(orgId: string) {
  return useVendorMutation(orgId, (vars: { vendorId: string; input: VendorBankAccountInput }) =>
    apiData<VendorBankAccountDto>(`${BASE}/${vars.vendorId}/bank-accounts`, {
      method: 'POST',
      body: vars.input,
      organizationId: orgId,
    }),
  );
}

export function useDecideBankAccount(orgId: string) {
  return useVendorMutation(
    orgId,
    (vars: { vendorId: string; bankAccountId: string; input: VendorBankDecisionInput }) =>
      apiData<VendorBankAccountDto>(
        `${BASE}/${vars.vendorId}/bank-accounts/${vars.bankAccountId}/decision`,
        { method: 'POST', body: vars.input, organizationId: orgId },
      ),
  );
}

export function useCancelBankAccount(orgId: string) {
  return useVendorMutation(
    orgId,
    (vars: { vendorId: string; bankAccountId: string; input: VendorBankCancelInput }) =>
      apiData<VendorBankAccountDto>(
        `${BASE}/${vars.vendorId}/bank-accounts/${vars.bankAccountId}/cancel`,
        { method: 'POST', body: vars.input, organizationId: orgId },
      ),
  );
}

/**
 * Audited reveal of a full account number (vendor.bank.approve). Same rules as the PAN
 * reveal: a mutation (never cached), `gcTime: 0`, the caller copies the value into
 * component state and calls `reset()`. Never log the result.
 */
export function useRevealBankAccount(orgId: string) {
  return useApiMutation({
    mutationFn: (vars: { vendorId: string; bankAccountId: string }) =>
      apiData<VendorBankRevealDto>(
        `${BASE}/${vars.vendorId}/bank-accounts/${vars.bankAccountId}/reveal`,
        { method: 'POST', organizationId: orgId },
      ),
    gcTime: 0,
    retry: false,
    invalidates: [tenantKeys.auditLogs(orgId)],
  });
}

/** Reload one vendor (after a version conflict or a change made elsewhere). */
export function useRefreshVendor(orgId: string) {
  const queryClient = useQueryClient();
  return (vendorId: string) =>
    queryClient.invalidateQueries({ queryKey: vendorKeys.detail(orgId, vendorId) });
}
