'use client';

import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import {
  IDEMPOTENCY_KEY_HEADER,
  type BillStatus,
  type CursorPageMeta,
  type DirectBillInput,
  type ExpenseClaimDetailDto,
  type ExpenseClaimDto,
  type ExpenseClaimInput,
  type ExpenseClaimStatus,
  type PayablesReasonInput,
  type PayablesVersionInput,
  type PurchaseBillInput,
  type ReimbursementInput,
  type VendorBillDetailDto,
  type VendorBillDto,
  type VendorDto,
  type VendorPaymentDetailDto,
  type VendorPaymentDto,
  type VendorPaymentInput,
  type VendorPaymentPaidInput,
  type VendorPaymentStatus,
} from '@buildora/shared';
import { apiData, apiRequest } from '@/lib/api-client';
import { tenantKeys, useApiMutation } from '@/lib/query';

const BASE = '/organization/payables';

/** Every key starts with ['org', orgId, 'payables'] so one invalidation refreshes all. */
export const payablesKeys = {
  all: tenantKeys.payables,
  bills: (orgId: string, filters: object) =>
    [...tenantKeys.payables(orgId), 'bills', filters] as const,
  bill: (orgId: string, id: string) => [...tenantKeys.payables(orgId), 'bill', id] as const,
  payments: (orgId: string, filters: object) =>
    [...tenantKeys.payables(orgId), 'payments', filters] as const,
  payment: (orgId: string, id: string) => [...tenantKeys.payables(orgId), 'payment', id] as const,
  claims: (orgId: string, filters: object) =>
    [...tenantKeys.payables(orgId), 'claims', filters] as const,
  claim: (orgId: string, id: string) => [...tenantKeys.payables(orgId), 'claim', id] as const,
  vendors: (orgId: string) => [...tenantKeys.vendors(orgId), 'payables-options'] as const,
};

type Page<T> = { data: T[]; meta: CursorPageMeta };

const nextCursor = (last: { meta: CursorPageMeta }) =>
  last.meta.hasMore ? (last.meta.nextCursor ?? undefined) : undefined;

/** Writes refresh payables, purchasing (billed quantities), approvals, ledgers and audit. */
function usePayablesMutation<TVars, TData>(orgId: string, fn: (vars: TVars) => Promise<TData>) {
  return useApiMutation({
    mutationFn: fn,
    invalidates: [
      tenantKeys.payables(orgId),
      tenantKeys.procurement(orgId),
      tenantKeys.approvals(orgId),
      tenantKeys.finance(orgId),
      tenantKeys.auditLogs(orgId),
    ],
  });
}

// ─── Bills ─────────────────────────────────────────────────────────────────────

export interface BillFilters {
  /** A status, or PAYABLE (posted with something left to pay). */
  status?: BillStatus | 'PAYABLE' | undefined;
  vendorId?: string | undefined;
  q?: string | undefined;
}

export function useBills(orgId: string, filters: BillFilters, pageSize: number, enabled = true) {
  return useInfiniteQuery({
    queryKey: payablesKeys.bills(orgId, { ...filters, pageSize }),
    queryFn: ({ pageParam, signal }) =>
      apiRequest<Page<VendorBillDto>>(`${BASE}/bills`, {
        organizationId: orgId,
        signal,
        query: {
          pageSize,
          cursor: pageParam,
          status: filters.status,
          vendorId: filters.vendorId,
          q: filters.q || undefined,
        },
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: nextCursor,
    placeholderData: (previous) => previous,
    enabled,
  });
}

/** Posted bills of one vendor with something left to pay (the payment dialog). */
export function usePayableBills(orgId: string, vendorId: string, enabled = true) {
  return useQuery({
    queryKey: payablesKeys.bills(orgId, { payableFor: vendorId }),
    queryFn: ({ signal }) =>
      apiData<VendorBillDto[]>(`${BASE}/bills`, {
        organizationId: orgId,
        signal,
        query: { vendorId, status: 'PAYABLE', pageSize: 100 },
      }),
    enabled: enabled && Boolean(vendorId),
  });
}

export function useBill(orgId: string, id: string, enabled = true) {
  return useQuery({
    queryKey: payablesKeys.bill(orgId, id),
    queryFn: ({ signal }) =>
      apiData<VendorBillDetailDto>(`${BASE}/bills/${id}`, { organizationId: orgId, signal }),
    enabled,
  });
}

export function useCreatePurchaseBill(orgId: string) {
  return usePayablesMutation(orgId, (input: PurchaseBillInput) =>
    apiData<VendorBillDetailDto>(`${BASE}/bills`, {
      method: 'POST',
      body: input,
      organizationId: orgId,
    }),
  );
}

export function useCreateDirectBill(orgId: string) {
  return usePayablesMutation(orgId, (input: DirectBillInput) =>
    apiData<VendorBillDetailDto>(`${BASE}/bills/direct`, {
      method: 'POST',
      body: input,
      organizationId: orgId,
    }),
  );
}

type BillAction =
  | { kind: 'withdraw'; input: PayablesVersionInput }
  | { kind: 'cancel'; input: PayablesReasonInput };

export function useBillAction(orgId: string) {
  return usePayablesMutation(orgId, (vars: { id: string } & BillAction) =>
    apiData<VendorBillDetailDto>(`${BASE}/bills/${vars.id}/${vars.kind}`, {
      method: 'POST',
      body: vars.input,
      organizationId: orgId,
    }),
  );
}

// ─── Vendor payments ───────────────────────────────────────────────────────────

export interface PaymentFilters {
  status?: VendorPaymentStatus | undefined;
  q?: string | undefined;
}

export function useVendorPayments(
  orgId: string,
  filters: PaymentFilters,
  pageSize: number,
  enabled = true,
) {
  return useInfiniteQuery({
    queryKey: payablesKeys.payments(orgId, { ...filters, pageSize }),
    queryFn: ({ pageParam, signal }) =>
      apiRequest<Page<VendorPaymentDto>>(`${BASE}/payments`, {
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

export function useVendorPayment(orgId: string, id: string, enabled = true) {
  return useQuery({
    queryKey: payablesKeys.payment(orgId, id),
    queryFn: ({ signal }) =>
      apiData<VendorPaymentDetailDto>(`${BASE}/payments/${id}`, { organizationId: orgId, signal }),
    enabled,
  });
}

/**
 * Prepare a payment. `idempotencyKey` is created once per dialog opening and sent on every
 * try, so a retry after a timeout or a double click never prepares it twice.
 */
export function useCreateVendorPayment(orgId: string) {
  return usePayablesMutation(orgId, (vars: { idempotencyKey: string; input: VendorPaymentInput }) =>
    apiData<VendorPaymentDetailDto>(`${BASE}/payments`, {
      method: 'POST',
      body: vars.input,
      organizationId: orgId,
      headers: { [IDEMPOTENCY_KEY_HEADER]: vars.idempotencyKey },
    }),
  );
}

type PaymentAction =
  | { kind: 'withdraw'; input: PayablesVersionInput }
  | { kind: 'cancel'; input: PayablesReasonInput }
  | { kind: 'reverse'; input: PayablesReasonInput }
  | { kind: 'paid'; input: VendorPaymentPaidInput };

export function useVendorPaymentAction(orgId: string) {
  return usePayablesMutation(orgId, (vars: { id: string } & PaymentAction) =>
    apiData<VendorPaymentDetailDto>(`${BASE}/payments/${vars.id}/${vars.kind}`, {
      method: 'POST',
      body: vars.input,
      organizationId: orgId,
    }),
  );
}

// ─── Expense claims ────────────────────────────────────────────────────────────

export interface ClaimFilters {
  status?: ExpenseClaimStatus | undefined;
  mine?: boolean | undefined;
  q?: string | undefined;
}

export function useClaims(orgId: string, filters: ClaimFilters, pageSize: number, enabled = true) {
  return useInfiniteQuery({
    queryKey: payablesKeys.claims(orgId, { ...filters, pageSize }),
    queryFn: ({ pageParam, signal }) =>
      apiRequest<Page<ExpenseClaimDto>>(`${BASE}/claims`, {
        organizationId: orgId,
        signal,
        query: {
          pageSize,
          cursor: pageParam,
          status: filters.status,
          mine: filters.mine ? 'true' : undefined,
          q: filters.q || undefined,
        },
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: nextCursor,
    placeholderData: (previous) => previous,
    enabled,
  });
}

export function useClaim(orgId: string, id: string, enabled = true) {
  return useQuery({
    queryKey: payablesKeys.claim(orgId, id),
    queryFn: ({ signal }) =>
      apiData<ExpenseClaimDetailDto>(`${BASE}/claims/${id}`, { organizationId: orgId, signal }),
    enabled,
  });
}

export function useCreateClaim(orgId: string) {
  return usePayablesMutation(orgId, (input: ExpenseClaimInput) =>
    apiData<ExpenseClaimDetailDto>(`${BASE}/claims`, {
      method: 'POST',
      body: input,
      organizationId: orgId,
    }),
  );
}

type ClaimAction =
  | { kind: 'withdraw'; input: PayablesVersionInput }
  | { kind: 'reimburse'; input: ReimbursementInput };

export function useClaimAction(orgId: string) {
  return usePayablesMutation(orgId, (vars: { id: string } & ClaimAction) =>
    apiData<ExpenseClaimDetailDto>(`${BASE}/claims/${vars.id}/${vars.kind}`, {
      method: 'POST',
      body: vars.input,
      organizationId: orgId,
    }),
  );
}

// ─── Vendors to choose from ────────────────────────────────────────────────────

/** Active vendors (suppliers and contractors the member may see), for bills and payments. */
export function useVendorOptions(orgId: string, enabled = true) {
  return useQuery({
    queryKey: payablesKeys.vendors(orgId),
    queryFn: ({ signal }) =>
      apiData<VendorDto[]>('/organization/vendors', {
        organizationId: orgId,
        signal,
        query: { pageSize: 100 },
      }),
    staleTime: 60_000,
    enabled,
  });
}
