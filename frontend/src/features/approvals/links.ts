import type { ApprovalEntityType, ApprovalRequestDto } from '@buildora/shared';

/** Where each kind of document lives (path inside the workspace). */
const ENTITY_PATHS: Record<ApprovalEntityType, (id: string) => string> = {
  STOCK_ADJUSTMENT: (id) => `/inventory/movements/${id}`,
  // Phase 7.4 adds the purchasing pages.
  PURCHASE_REQUEST: (id) => `/procurement/requests/${id}`,
  PURCHASE_ORDER: (id) => `/procurement/orders/${id}`,
  VENDOR_BILL: (id) => `/finance/bills/${id}`,
  VENDOR_PAYMENT: (id) => `/finance/vendor-payments/${id}`,
  EXPENSE_CLAIM: (id) => `/finance/expenses/${id}`,
};

export function approvalHref(request: Pick<ApprovalRequestDto, 'entityType' | 'entityId'>) {
  return ENTITY_PATHS[request.entityType](request.entityId);
}
