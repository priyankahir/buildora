import type { ErrorCode } from './error-codes.js';

/** Response envelope for a single resource. */
export interface ApiItemResponse<T> {
  data: T;
}

/** Cursor (keyset) pagination metadata. */
export interface CursorPageMeta {
  pageSize: number;
  nextCursor: string | null;
  hasMore: boolean;
}

/** Offset pagination metadata (small lists only). */
export interface OffsetPageMeta {
  page: number;
  pageSize: number;
  total: number;
}

/** Response envelope for a list of resources. */
export interface ApiListResponse<T, M = CursorPageMeta | OffsetPageMeta> {
  data: T[];
  meta: M;
}

export interface ApiFieldError {
  field: string;
  message: string;
}

/** Response envelope for every error. */
export interface ApiErrorResponse {
  error: {
    code: ErrorCode | (string & {});
    message: string;
    details?: ApiFieldError[];
    requestId?: string;
  };
}

/** Hard cap on page size for every list endpoint (docs/DATABASE_INDEXING_STRATEGY.md §3). */
export const MAX_PAGE_SIZE = 100;
export const DEFAULT_PAGE_SIZE = 25;
