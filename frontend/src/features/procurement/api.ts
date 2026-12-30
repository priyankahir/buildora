'use client';

import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CursorPageMeta,
  GoodsReceiptInput,
  ProcurementReasonInput,
  ProcurementVersionInput,
  PurchaseOrderDetailDto,
  PurchaseOrderDto,
  PurchaseOrderInput,
  PurchaseOrderStatus,
  PurchaseRequestDetailDto,
  PurchaseRequestDto,
  PurchaseRequestInput,
  PurchaseRequestStatus,
  QuotationDto,
  QuotationInput,
  VendorDto,
} from '@buildora/shared';
import { apiData, apiRequest } from '@/lib/api-client';
import { tenantKeys, useApiMutation } from '@/lib/query';

const BASE = '/organization/procurement';

/** Every key starts with ['org', orgId, 'procurement'] so one invalidation refreshes all. */
export const procurementKeys = {
  all: tenantKeys.procurement,
  requests: (orgId: string, filters: object) =>
    [...tenantKeys.procurement(orgId), 'requests', filters] as const,
  request: (orgId: string, id: string) =>
    [...tenantKeys.procurement(orgId), 'request', id] as const,
  quotations: (orgId: string, requestId: string) =>
    [...tenantKeys.procurement(orgId), 'quotations', requestId] as const,
  orders: (orgId: string, filters: object) =>
    [...tenantKeys.procurement(orgId), 'orders', filters] as const,
  order: (orgId: string, id: string) => [...tenantKeys.procurement(orgId), 'order', id] as const,
  suppliers: (orgId: string) => [...tenantKeys.vendors(orgId), 'supplier-options'] as const,
};

type Page<T> = { data: T[]; meta: CursorPageMeta };

const nextCursor = (last: { meta: CursorPageMeta }) =>
  last.meta.hasMore ? (last.meta.nextCursor ?? undefined) : undefined;

export interface RequestFilters {
  status?: PurchaseRequestStatus | undefined;
  q?: string | undefined;
}

export function usePurchaseRequests(
  orgId: string,
  filters: RequestFilters,
  pageSize: number,
  enabled = true,
) {
  return useInfiniteQuery({
    queryKey: procurementKeys.requests(orgId, { ...filters, pageSize }),
    queryFn: ({ pageParam, signal }) =>
      apiRequest<Page<PurchaseRequestDto>>(`${BASE}/requests`, {
        organizationId: orgId,
        signal,
        query: { pageSize, cursor: pageParam, status: filters.status, q: filters.q || undefined },
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: nextCursor,
    placeholderData: (previous) => previous,
    enabled,
  });
}

export function usePurchaseRequest(orgId: string, id: string) {
  return useQuery({
    queryKey: procurementKeys.request(orgId, id),
    queryFn: ({ signal }) =>
      apiData<PurchaseRequestDetailDto>(`${BASE}/requests/${id}`, {
        organizationId: orgId,
        signal,
      }),
  });
}

export function useQuotations(orgId: string, requestId: string, enabled = true) {
  return useQuery({
    queryKey: procurementKeys.quotations(orgId, requestId),
    queryFn: ({ signal }) =>
      apiData<QuotationDto[]>(`${BASE}/requests/${requestId}/quotations`, {
        organizationId: orgId,
        signal,
      }),
    enabled,
  });
}

export interface OrderFilters {
  status?: PurchaseOrderStatus | undefined;
  q?: string | undefined;
}

export function usePurchaseOrders(
  orgId: string,
  filters: OrderFilters,
  pageSize: number,
  enabled = true,
) {
  return useInfiniteQuery({
    queryKey: procurementKeys.orders(orgId, { ...filters, pageSize }),
    queryFn: ({ pageParam, signal }) =>
      apiRequest<Page<PurchaseOrderDto>>(`${BASE}/orders`, {
        organizationId: orgId,
        signal,
        query: { pageSize, cursor: pageParam, status: filters.status, q: filters.q || undefined },
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: nextCursor,
    placeholderData: (previous) => previous,
    enabled,
  });
}

export function usePurchaseOrder(orgId: string, id: string) {
  return useQuery({
    queryKey: procurementKeys.order(orgId, id),
    queryFn: ({ signal }) =>
      apiData<PurchaseOrderDetailDto>(`${BASE}/orders/${id}`, { organizationId: orgId, signal }),
  });
}

/** Active suppliers for pickers (first 100). */
export function useSupplierOptions(orgId: string, enabled = true) {
  return useQuery({
    queryKey: procurementKeys.suppliers(orgId),
    queryFn: ({ signal }) =>
      apiRequest<Page<VendorDto>>('/organization/vendors', {
        organizationId: orgId,
        signal,
        query: { pageSize: 100, kind: 'SUPPLIER' },
      }),
    select: (page) => page.data,
    enabled,
  });
}

/**
 * After any purchasing change refresh purchasing, approvals (a new request or order opens
 * one), stock (receipts) and the audit log.
 */
function useProcurementMutation<TVars, TResult>(
  orgId: string,
  mutationFn: (vars: TVars) => Promise<TResult>,
) {
  return useApiMutation({
    mutationFn,
    invalidates: [
      procurementKeys.all(orgId),
      tenantKeys.approvals(orgId),
      tenantKeys.stock(orgId),
      tenantKeys.auditLogs(orgId),
    ],
  });
}

const post = <T>(orgId: string, path: string, body?: unknown) =>
  apiData<T>(`${BASE}${path}`, { method: 'POST', body, organizationId: orgId });

export function useCreatePurchaseRequest(orgId: string) {
  return useProcurementMutation(orgId, (input: PurchaseRequestInput) =>
    post<PurchaseRequestDetailDto>(orgId, '/requests', input),
  );
}

export function useWithdrawPurchaseRequest(orgId: string) {
  return useProcurementMutation(orgId, (vars: { id: string; input: ProcurementVersionInput }) =>
    post<PurchaseRequestDetailDto>(orgId, `/requests/${vars.id}/withdraw`, vars.input),
  );
}

export function useClosePurchaseRequest(orgId: string) {
  return useProcurementMutation(orgId, (vars: { id: string; input: ProcurementReasonInput }) =>
    post<PurchaseRequestDetailDto>(orgId, `/requests/${vars.id}/close`, vars.input),
  );
}

export function useRecordQuotation(orgId: string) {
  return useProcurementMutation(orgId, (vars: { requestId: string; input: QuotationInput }) =>
    post<QuotationDto>(orgId, `/requests/${vars.requestId}/quotations`, vars.input),
  );
}

export function useCancelQuotation(orgId: string) {
  return useProcurementMutation(orgId, (vars: { id: string; input: ProcurementVersionInput }) =>
    post<QuotationDto>(orgId, `/quotations/${vars.id}/cancel`, vars.input),
  );
}

export function useCreatePurchaseOrder(orgId: string) {
  return useProcurementMutation(orgId, (input: PurchaseOrderInput) =>
    post<PurchaseOrderDetailDto>(orgId, '/orders', input),
  );
}

export type OrderAction = 'withdraw' | 'issue';
export type OrderReasonAction = 'cancel' | 'close';

export function useOrderAction(orgId: string) {
  return useProcurementMutation(
    orgId,
    (vars: { id: string; action: OrderAction; input: ProcurementVersionInput }) =>
      post<PurchaseOrderDetailDto>(orgId, `/orders/${vars.id}/${vars.action}`, vars.input),
  );
}

export function useOrderReasonAction(orgId: string) {
  return useProcurementMutation(
    orgId,
    (vars: { id: string; action: OrderReasonAction; input: ProcurementReasonInput }) =>
      post<PurchaseOrderDetailDto>(orgId, `/orders/${vars.id}/${vars.action}`, vars.input),
  );
}

export function useReceiveGoods(orgId: string) {
  return useProcurementMutation(orgId, (vars: { id: string; input: GoodsReceiptInput }) =>
    post<PurchaseOrderDetailDto>(orgId, `/orders/${vars.id}/receipts`, vars.input),
  );
}

/** Reload purchasing data (after a version conflict or a change made elsewhere). */
export function useRefreshProcurement(orgId: string) {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: procurementKeys.all(orgId) });
}
