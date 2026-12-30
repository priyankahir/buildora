'use client';

import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import type {
  ApprovalDecisionInput,
  ApprovalEntityType,
  ApprovalListScope,
  ApprovalRequestDto,
  ApprovalRuleDto,
  ApprovalRuleInput,
  ApprovalRuleUpdateInput,
  CursorPageMeta,
} from '@buildora/shared';
import { apiData, apiRequest } from '@/lib/api-client';
import { tenantKeys, useApiMutation } from '@/lib/query';

/** Every key starts with ['org', orgId, 'approvals']. */
export const approvalKeys = {
  all: tenantKeys.approvals,
  list: (orgId: string, scope: ApprovalListScope) =>
    [...tenantKeys.approvals(orgId), 'list', scope] as const,
  count: (orgId: string) => [...tenantKeys.approvals(orgId), 'count'] as const,
  rules: (orgId: string) => [...tenantKeys.approvals(orgId), 'rules'] as const,
};

/** The area whose documents an approval decides (refreshed after a decision). */
/** What a decision on each kind of document can change (refreshed after deciding). */
const ENTITY_ROOTS: Record<ApprovalEntityType, ((orgId: string) => readonly string[])[]> = {
  STOCK_ADJUSTMENT: [tenantKeys.stock],
  PURCHASE_REQUEST: [tenantKeys.procurement],
  PURCHASE_ORDER: [tenantKeys.procurement],
  // Bills post to the ledger and change what is billed on purchase orders.
  VENDOR_BILL: [tenantKeys.payables, tenantKeys.procurement, tenantKeys.finance],
  VENDOR_PAYMENT: [tenantKeys.payables],
  EXPENSE_CLAIM: [tenantKeys.payables, tenantKeys.finance],
};

type Page<T> = { data: T[]; meta: CursorPageMeta };

export function useApprovals(orgId: string, scope: ApprovalListScope, pageSize = 25) {
  return useInfiniteQuery({
    queryKey: [...approvalKeys.list(orgId, scope), pageSize],
    queryFn: ({ pageParam, signal }) =>
      apiRequest<Page<ApprovalRequestDto>>('/organization/approvals', {
        organizationId: orgId,
        signal,
        query: { scope, pageSize, cursor: pageParam },
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) =>
      last.meta.hasMore ? (last.meta.nextCursor ?? undefined) : undefined,
    placeholderData: (previous) => previous,
  });
}

/** How many requests wait for the calling member (sidebar badge). */
export function useApprovalCount(orgId: string, enabled = true) {
  return useQuery({
    queryKey: approvalKeys.count(orgId),
    queryFn: () =>
      apiData<{ waitingForMe: number }>('/organization/approvals/count', { organizationId: orgId }),
    enabled,
    staleTime: 60_000,
  });
}

/** Approve or reject the current step; refreshes approvals and the document's own area. */
export function useDecideApproval(orgId: string, entityType: ApprovalEntityType) {
  return useApiMutation({
    mutationFn: (vars: { requestId: string; input: ApprovalDecisionInput }) =>
      apiData<ApprovalRequestDto>(`/organization/approvals/${vars.requestId}/decision`, {
        method: 'POST',
        body: vars.input,
        organizationId: orgId,
      }),
    invalidates: [
      approvalKeys.all(orgId),
      ...ENTITY_ROOTS[entityType].map((root) => root(orgId)),
      tenantKeys.dashboard(orgId),
      tenantKeys.auditLogs(orgId),
    ],
  });
}

export function useApprovalRules(orgId: string) {
  return useQuery({
    queryKey: approvalKeys.rules(orgId),
    queryFn: () =>
      apiData<ApprovalRuleDto[]>('/organization/approval-rules', { organizationId: orgId }),
  });
}

const ruleMutation = <TVars, TResult>(
  orgId: string,
  mutationFn: (vars: TVars) => Promise<TResult>,
) => ({ mutationFn, invalidates: [approvalKeys.rules(orgId), tenantKeys.auditLogs(orgId)] });

export function useCreateApprovalRule(orgId: string) {
  return useApiMutation(
    ruleMutation(orgId, (input: ApprovalRuleInput) =>
      apiData<ApprovalRuleDto>('/organization/approval-rules', {
        method: 'POST',
        body: input,
        organizationId: orgId,
      }),
    ),
  );
}

export function useUpdateApprovalRule(orgId: string) {
  return useApiMutation(
    ruleMutation(orgId, (vars: { ruleId: string; input: ApprovalRuleUpdateInput }) =>
      apiData<ApprovalRuleDto>(`/organization/approval-rules/${vars.ruleId}`, {
        method: 'PUT',
        body: vars.input,
        organizationId: orgId,
      }),
    ),
  );
}

export function useArchiveApprovalRule(orgId: string) {
  return useApiMutation(
    ruleMutation(orgId, (ruleId: string) =>
      apiRequest<unknown>(`/organization/approval-rules/${ruleId}/archive`, {
        method: 'POST',
        organizationId: orgId,
      }),
    ),
  );
}
