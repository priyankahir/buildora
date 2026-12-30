'use client';

/**
 * The one way screens talk to the API: TanStack Query.
 *
 *   - Reads  → a `useX()` hook in the feature's `api.ts` built on `useQuery` /
 *              `useInfiniteQuery`, with a key from that feature's key factory.
 *   - Writes → a `useX()` hook built on `useApiMutation` below, which says which
 *              cached data the change makes out of date (`invalidates`).
 *
 * Components never call `apiRequest`/`apiData` themselves (see docs/DESIGN_SYSTEM.md
 * §"Data fetching").
 */

import {
  useMutation,
  useQueryClient,
  type InvalidateQueryFilters,
  type QueryClient,
  type QueryKey,
  type UseMutationOptions,
} from '@tanstack/react-query';

/**
 * Root keys of every area of a workspace. Each tenant key starts with ['org', orgId], so
 * switching organizations drops them all (docs/ARCHITECTURE.md §5), and a feature's own
 * key factory extends its root here. Use these when one feature refreshes another's data.
 */
export const tenantKeys = {
  /** Every tenant query of every organization (used when switching organizations). */
  everything: ['org'] as const,
  all: (orgId: string) => ['org', orgId] as const,
  projects: (orgId: string) => ['org', orgId, 'projects'] as const,
  crm: (orgId: string) => ['org', orgId, 'crm'] as const,
  customers: (orgId: string) => ['org', orgId, 'customers'] as const,
  vendors: (orgId: string) => ['org', orgId, 'vendors'] as const,
  stock: (orgId: string) => ['org', orgId, 'stock'] as const,
  approvals: (orgId: string) => ['org', orgId, 'approvals'] as const,
  procurement: (orgId: string) => ['org', orgId, 'procurement'] as const,
  bookings: (orgId: string) => ['org', orgId, 'bookings'] as const,
  paymentPlans: (orgId: string) => ['org', orgId, 'payment-plans'] as const,
  finance: (orgId: string) => ['org', orgId, 'finance'] as const,
  payables: (orgId: string) => ['org', orgId, 'payables'] as const,
  documents: (orgId: string) => ['org', orgId, 'documents'] as const,
  profile: (orgId: string) => ['org', orgId, 'profile'] as const,
  dashboard: (orgId: string) => ['org', orgId, 'dashboard'] as const,
  auditLogs: (orgId: string) => ['org', orgId, 'audit-logs'] as const,
};

/** A key prefix to refresh, or full filters (e.g. `refetchType: 'none'` to only mark stale). */
export type Invalidation = QueryKey | (InvalidateQueryFilters & { queryKey: QueryKey });

function toFilters(item: Invalidation): InvalidateQueryFilters {
  return Array.isArray(item) ? { queryKey: item } : (item as InvalidateQueryFilters);
}

/** Refresh several key prefixes together; resolves when the active ones have refetched. */
export function invalidateAll(queryClient: QueryClient, items: readonly Invalidation[]) {
  return Promise.all(items.map((item) => queryClient.invalidateQueries(toFilters(item))));
}

export interface ApiMutationOptions<TData, TVars> extends Omit<
  UseMutationOptions<TData, Error, TVars>,
  'mutationFn' | 'onSuccess'
> {
  mutationFn: (vars: TVars) => Promise<TData>;
  /**
   * Cached data this change makes out of date. Refetched before the mutation resolves, so
   * a dialog that closes on success shows fresh data straight away.
   */
  invalidates?: readonly Invalidation[] | ((data: TData, vars: TVars) => readonly Invalidation[]);
  /** Also out of date, but refreshed in the background (the mutation does not wait). */
  alsoInvalidates?: readonly Invalidation[];
  /** Runs first, e.g. to put the server's answer straight into the cache. */
  onSuccess?: (data: TData, vars: TVars, queryClient: QueryClient) => unknown;
}

/**
 * `useMutation` plus the refresh that follows every successful change.
 *
 * @example
 * export function useArchiveCustomer(orgId: string) {
 *   return useApiMutation({
 *     mutationFn: (customerId: string) =>
 *       apiRequest<void>(`/organization/customers/${customerId}/archive`, {
 *         method: 'POST',
 *         organizationId: orgId,
 *       }),
 *     invalidates: [tenantKeys.customers(orgId), tenantKeys.auditLogs(orgId)],
 *   });
 * }
 */
export function useApiMutation<TData = unknown, TVars = void>({
  mutationFn,
  invalidates,
  alsoInvalidates,
  onSuccess,
  ...options
}: ApiMutationOptions<TData, TVars>) {
  const queryClient = useQueryClient();
  return useMutation<TData, Error, TVars>({
    ...options,
    mutationFn,
    onSuccess: async (data, vars) => {
      await onSuccess?.(data, vars, queryClient);
      for (const item of alsoInvalidates ?? []) {
        void queryClient.invalidateQueries(toFilters(item));
      }
      const items = typeof invalidates === 'function' ? invalidates(data, vars) : invalidates;
      if (items?.length) await invalidateAll(queryClient, items);
    },
  });
}
