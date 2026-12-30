-- Phase 7.5: vendor bills, vendor payments and expense claims go through the approvals
-- engine. Additive: three new values of the approval document type; no data changes.
ALTER TYPE "ApprovalEntityType" ADD VALUE 'VENDOR_BILL';
ALTER TYPE "ApprovalEntityType" ADD VALUE 'VENDOR_PAYMENT';
ALTER TYPE "ApprovalEntityType" ADD VALUE 'EXPENSE_CLAIM';
