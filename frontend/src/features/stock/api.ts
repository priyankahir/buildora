'use client';

import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CursorPageMeta,
  InventoryItemDto,
  InventoryItemInput,
  InventoryItemUpdateInput,
  ProjectConsumptionDto,
  StockAdjustmentInput,
  StockBalanceDto,
  StockCancelInput,
  StockDecisionInput,
  StockDocumentDetailDto,
  StockDocumentDto,
  StockDocumentStatus,
  StockDocumentType,
  StockIssueInput,
  StockLedgerEntryDto,
  StockTransferInput,
  WarehouseDto,
  WarehouseInput,
  WarehouseUpdateInput,
} from '@buildora/shared';
import { apiData, apiRequest } from '@/lib/api-client';
import { tenantKeys, useApiMutation } from '@/lib/query';

const BASE = '/organization/stock';

/** Every key starts with ['org', orgId, 'stock'] so one invalidation refreshes all of it. */
export const stockKeys = {
  all: tenantKeys.stock,
  items: (orgId: string, filters: object) =>
    [...tenantKeys.stock(orgId), 'items', filters] as const,
  item: (orgId: string, itemId: string) => [...tenantKeys.stock(orgId), 'item', itemId] as const,
  warehouses: (orgId: string, includeArchived: boolean) =>
    [...tenantKeys.stock(orgId), 'warehouses', includeArchived] as const,
  balances: (orgId: string, filters: object) =>
    [...tenantKeys.stock(orgId), 'balances', filters] as const,
  documents: (orgId: string, filters: object) =>
    [...tenantKeys.stock(orgId), 'documents', filters] as const,
  document: (orgId: string, documentId: string) =>
    [...tenantKeys.stock(orgId), 'document', documentId] as const,
  ledger: (orgId: string, filters: object) =>
    [...tenantKeys.stock(orgId), 'ledger', filters] as const,
  consumption: (orgId: string, projectId: string) =>
    [...tenantKeys.stock(orgId), 'consumption', projectId] as const,
};

type Page<T> = { data: T[]; meta: CursorPageMeta };

const nextCursor = (last: { meta: CursorPageMeta }) =>
  last.meta.hasMore ? (last.meta.nextCursor ?? undefined) : undefined;

export interface ItemFilters {
  q?: string | undefined;
  lowStock?: boolean | undefined;
  includeArchived?: boolean | undefined;
}

/** Items, newest first, page by page. */
export function useItems(orgId: string, filters: ItemFilters, pageSize: number, enabled = true) {
  return useInfiniteQuery({
    queryKey: stockKeys.items(orgId, { ...filters, pageSize }),
    queryFn: ({ pageParam, signal }) =>
      apiRequest<Page<InventoryItemDto>>(`${BASE}/items`, {
        organizationId: orgId,
        signal,
        query: {
          pageSize,
          cursor: pageParam,
          q: filters.q || undefined,
          lowStock: filters.lowStock ? 'true' : undefined,
          includeArchived: filters.includeArchived ? 'true' : undefined,
        },
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: nextCursor,
    placeholderData: (previous) => previous,
    enabled,
  });
}

/** Active items for pickers (first 100, newest first). */
export function useItemOptions(orgId: string, enabled = true) {
  return useQuery({
    queryKey: stockKeys.items(orgId, { options: true }),
    queryFn: ({ signal }) =>
      apiRequest<Page<InventoryItemDto>>(`${BASE}/items`, {
        organizationId: orgId,
        signal,
        query: { pageSize: 100 },
      }),
    select: (page) => page.data,
    enabled,
  });
}

export function useItem(orgId: string, itemId: string) {
  return useQuery({
    queryKey: stockKeys.item(orgId, itemId),
    queryFn: ({ signal }) =>
      apiData<InventoryItemDto>(`${BASE}/items/${itemId}`, { organizationId: orgId, signal }),
  });
}

export function useWarehouses(orgId: string, includeArchived = false, enabled = true) {
  return useQuery({
    queryKey: stockKeys.warehouses(orgId, includeArchived),
    queryFn: ({ signal }) =>
      apiData<WarehouseDto[]>(`${BASE}/warehouses`, {
        organizationId: orgId,
        signal,
        query: { includeArchived: includeArchived ? 'true' : undefined },
      }),
    enabled,
  });
}

export interface BalanceFilters {
  warehouseId?: string | undefined;
  q?: string | undefined;
}

export function useBalances(orgId: string, filters: BalanceFilters, enabled = true) {
  return useQuery({
    queryKey: stockKeys.balances(orgId, filters),
    queryFn: ({ signal }) =>
      apiData<StockBalanceDto[]>(`${BASE}/balances`, {
        organizationId: orgId,
        signal,
        query: { warehouseId: filters.warehouseId, q: filters.q || undefined },
      }),
    placeholderData: (previous) => previous,
    enabled,
  });
}

export interface DocumentFilters {
  type?: StockDocumentType | undefined;
  status?: StockDocumentStatus | undefined;
  warehouseId?: string | undefined;
}

export function useStockDocuments(
  orgId: string,
  filters: DocumentFilters,
  pageSize: number,
  enabled = true,
) {
  return useInfiniteQuery({
    queryKey: stockKeys.documents(orgId, { ...filters, pageSize }),
    queryFn: ({ pageParam, signal }) =>
      apiRequest<Page<StockDocumentDto>>(`${BASE}/documents`, {
        organizationId: orgId,
        signal,
        query: { pageSize, cursor: pageParam, ...filters },
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: nextCursor,
    placeholderData: (previous) => previous,
    enabled,
  });
}

export function useStockDocument(orgId: string, documentId: string) {
  return useQuery({
    queryKey: stockKeys.document(orgId, documentId),
    queryFn: ({ signal }) =>
      apiData<StockDocumentDetailDto>(`${BASE}/documents/${documentId}`, {
        organizationId: orgId,
        signal,
      }),
  });
}

export function useLedger(orgId: string, itemId: string, warehouseId?: string) {
  return useInfiniteQuery({
    queryKey: stockKeys.ledger(orgId, { itemId, warehouseId }),
    queryFn: ({ pageParam, signal }) =>
      apiRequest<Page<StockLedgerEntryDto>>(`${BASE}/ledger`, {
        organizationId: orgId,
        signal,
        query: { itemId, warehouseId, pageSize: 50, cursor: pageParam },
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: nextCursor,
  });
}

export function useProjectConsumption(orgId: string, projectId: string | undefined) {
  return useQuery({
    queryKey: stockKeys.consumption(orgId, projectId ?? ''),
    queryFn: ({ signal }) =>
      apiData<ProjectConsumptionDto[]>(`${BASE}/consumption`, {
        organizationId: orgId,
        signal,
        query: { projectId },
      }),
    enabled: Boolean(projectId),
  });
}

/** After any stock change, refresh everything about stock (and the audit log). */
function useStockMutation<TVars, TResult>(
  orgId: string,
  mutationFn: (vars: TVars) => Promise<TResult>,
) {
  return useApiMutation({
    mutationFn,
    invalidates: [stockKeys.all(orgId), tenantKeys.auditLogs(orgId)],
  });
}

const post = <T>(orgId: string, path: string, body?: unknown) =>
  apiData<T>(`${BASE}${path}`, { method: 'POST', body, organizationId: orgId });

export function useCreateItem(orgId: string) {
  return useStockMutation(orgId, (input: InventoryItemInput) =>
    post<InventoryItemDto>(orgId, '/items', input),
  );
}

export function useUpdateItem(orgId: string) {
  return useStockMutation(orgId, (vars: { itemId: string; input: InventoryItemUpdateInput }) =>
    apiData<InventoryItemDto>(`${BASE}/items/${vars.itemId}`, {
      method: 'PUT',
      body: vars.input,
      organizationId: orgId,
    }),
  );
}

export function useArchiveItem(orgId: string) {
  return useStockMutation(orgId, (itemId: string) =>
    apiRequest<void>(`${BASE}/items/${itemId}/archive`, { method: 'POST', organizationId: orgId }),
  );
}

export function useCreateWarehouse(orgId: string) {
  return useStockMutation(orgId, (input: WarehouseInput) =>
    post<WarehouseDto>(orgId, '/warehouses', input),
  );
}

export function useUpdateWarehouse(orgId: string) {
  return useStockMutation(orgId, (vars: { warehouseId: string; input: WarehouseUpdateInput }) =>
    apiData<WarehouseDto>(`${BASE}/warehouses/${vars.warehouseId}`, {
      method: 'PUT',
      body: vars.input,
      organizationId: orgId,
    }),
  );
}

export function useArchiveWarehouse(orgId: string) {
  return useStockMutation(orgId, (warehouseId: string) =>
    apiRequest<void>(`${BASE}/warehouses/${warehouseId}/archive`, {
      method: 'POST',
      organizationId: orgId,
    }),
  );
}

export type MovementKind = 'ISSUE' | 'RETURN' | 'TRANSFER' | 'ADJUSTMENT';
export type MovementInput = StockIssueInput | StockTransferInput | StockAdjustmentInput;

const MOVEMENT_PATH: Record<MovementKind, string> = {
  ISSUE: '/issues',
  RETURN: '/returns',
  TRANSFER: '/transfers',
  ADJUSTMENT: '/adjustments',
};

/** Issue, return, transfer (posted at once) or request an adjustment. */
export function useRecordMovement(orgId: string) {
  return useStockMutation(orgId, (vars: { kind: MovementKind; input: MovementInput }) =>
    post<StockDocumentDetailDto>(orgId, MOVEMENT_PATH[vars.kind], vars.input),
  );
}

export function useDecideAdjustment(orgId: string) {
  return useStockMutation(orgId, (vars: { documentId: string; input: StockDecisionInput }) =>
    post<StockDocumentDetailDto>(orgId, `/documents/${vars.documentId}/decision`, vars.input),
  );
}

export function useWithdrawAdjustment(orgId: string) {
  return useStockMutation(orgId, (vars: { documentId: string; input: StockCancelInput }) =>
    post<StockDocumentDetailDto>(orgId, `/documents/${vars.documentId}/withdraw`, vars.input),
  );
}

/** Reload stock data (after a version conflict or a change made elsewhere). */
export function useRefreshStock(orgId: string) {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: stockKeys.all(orgId) });
}
