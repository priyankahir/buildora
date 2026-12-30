-- CreateEnum
CREATE TYPE "VendorBillKind" AS ENUM ('PURCHASE_ORDER', 'DIRECT');

-- CreateEnum
CREATE TYPE "VendorBillStatus" AS ENUM ('PENDING_APPROVAL', 'POSTED', 'PARTIALLY_PAID', 'PAID', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "VendorPaymentStatus" AS ENUM ('PENDING_APPROVAL', 'APPROVED', 'PAID', 'REJECTED', 'CANCELLED', 'REVERSED');

-- CreateEnum
CREATE TYPE "ExpenseClaimStatus" AS ENUM ('PENDING_APPROVAL', 'APPROVED', 'REIMBURSED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ExpenseCategory" AS ENUM ('TRAVEL', 'LOCAL_CONVEYANCE', 'FUEL', 'LODGING', 'FOOD', 'SITE_EXPENSE', 'COMMUNICATION', 'OFFICE_SUPPLIES', 'OTHER');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "DocumentCategory" ADD VALUE 'VENDOR_BILL_COPY';
ALTER TYPE "DocumentCategory" ADD VALUE 'EXPENSE_RECEIPT';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "DocumentEntityType" ADD VALUE 'VENDOR_BILL';
ALTER TYPE "DocumentEntityType" ADD VALUE 'EXPENSE_CLAIM';

-- AlterTable
ALTER TABLE "documents" ADD COLUMN     "expense_claim_id" UUID,
ADD COLUMN     "vendor_bill_id" UUID;

-- CreateTable
CREATE TABLE "vendor_bills" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "bill_number" VARCHAR(20) NOT NULL,
    "kind" "VendorBillKind" NOT NULL,
    "status" "VendorBillStatus" NOT NULL,
    "vendor_id" UUID NOT NULL,
    "supplier_invoice_number" VARCHAR(50) NOT NULL,
    "invoice_date" DATE NOT NULL,
    "due_date" DATE,
    "purchase_order_id" UUID,
    "project_id" UUID,
    "taxable_value" DECIMAL(18,2) NOT NULL,
    "gst_amount" DECIMAL(18,2) NOT NULL,
    "total" DECIMAL(18,2) NOT NULL,
    "tds_section" VARCHAR(10),
    "tds_rate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "tds_amount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "payable_amount" DECIMAL(18,2) NOT NULL,
    "paid_amount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "approval_reason" VARCHAR(300),
    "notes" VARCHAR(500),
    "journal_entry_id" UUID,
    "cancellation_journal_entry_id" UUID,
    "created_by_member_id" UUID NOT NULL,
    "decided_at" TIMESTAMPTZ(3),
    "rejection_reason" VARCHAR(500),
    "cancel_reason" VARCHAR(300),
    "cancelled_by_member_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "vendor_bills_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_bill_lines" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "bill_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "order_line_id" UUID,
    "item_id" UUID,
    "description" VARCHAR(200),
    "account_id" UUID,
    "quantity" DECIMAL(18,3),
    "rate" DECIMAL(18,4),
    "gst_rate" DECIMAL(5,2) NOT NULL,
    "taxable_value" DECIMAL(18,2) NOT NULL,
    "gst_amount" DECIMAL(18,2) NOT NULL,

    CONSTRAINT "vendor_bill_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_payments" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "payment_number" VARCHAR(20) NOT NULL,
    "idempotency_key" UUID NOT NULL,
    "status" "VendorPaymentStatus" NOT NULL,
    "vendor_id" UUID NOT NULL,
    "mode" "PaymentMode" NOT NULL,
    "paid_from_account_id" UUID NOT NULL,
    "vendor_bank_account_id" UUID,
    "amount" DECIMAL(18,2) NOT NULL,
    "payment_date" DATE,
    "reference_number" VARCHAR(60),
    "notes" VARCHAR(500),
    "journal_entry_id" UUID,
    "reversal_journal_entry_id" UUID,
    "created_by_member_id" UUID NOT NULL,
    "decided_at" TIMESTAMPTZ(3),
    "paid_by_member_id" UUID,
    "paid_at" TIMESTAMPTZ(3),
    "reversed_by_member_id" UUID,
    "status_reason" VARCHAR(500),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "vendor_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_payment_allocations" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "bill_id" UUID NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,

    CONSTRAINT "vendor_payment_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expense_claims" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "claim_number" VARCHAR(20) NOT NULL,
    "status" "ExpenseClaimStatus" NOT NULL,
    "title" VARCHAR(150) NOT NULL,
    "project_id" UUID,
    "claimant_member_id" UUID NOT NULL,
    "total" DECIMAL(18,2) NOT NULL,
    "notes" VARCHAR(500),
    "journal_entry_id" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "rejection_reason" VARCHAR(500),
    "reimbursement_date" DATE,
    "reimbursement_mode" "PaymentMode",
    "reimbursement_reference" VARCHAR(60),
    "paid_from_account_id" UUID,
    "reimbursed_by_member_id" UUID,
    "reimbursed_at" TIMESTAMPTZ(3),
    "reimbursement_journal_entry_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "expense_claims_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expense_claim_lines" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "claim_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "expense_date" DATE NOT NULL,
    "category" "ExpenseCategory" NOT NULL,
    "description" VARCHAR(200) NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,

    CONSTRAINT "expense_claim_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "vendor_bills_organization_id_status_idx" ON "vendor_bills"("organization_id", "status");

-- CreateIndex
CREATE INDEX "vendor_bills_organization_id_vendor_id_idx" ON "vendor_bills"("organization_id", "vendor_id");

-- CreateIndex
CREATE INDEX "vendor_bills_organization_id_purchase_order_id_idx" ON "vendor_bills"("organization_id", "purchase_order_id");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_bills_organization_id_bill_number_key" ON "vendor_bills"("organization_id", "bill_number");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_bills_organization_id_id_key" ON "vendor_bills"("organization_id", "id");

-- CreateIndex
CREATE INDEX "vendor_bill_lines_organization_id_order_line_id_idx" ON "vendor_bill_lines"("organization_id", "order_line_id");

-- CreateIndex
CREATE INDEX "vendor_bill_lines_organization_id_item_id_idx" ON "vendor_bill_lines"("organization_id", "item_id");

-- CreateIndex
CREATE INDEX "vendor_bill_lines_organization_id_account_id_idx" ON "vendor_bill_lines"("organization_id", "account_id");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_bill_lines_organization_id_bill_id_line_no_key" ON "vendor_bill_lines"("organization_id", "bill_id", "line_no");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_bill_lines_organization_id_id_key" ON "vendor_bill_lines"("organization_id", "id");

-- CreateIndex
CREATE INDEX "vendor_payments_organization_id_status_idx" ON "vendor_payments"("organization_id", "status");

-- CreateIndex
CREATE INDEX "vendor_payments_organization_id_vendor_id_idx" ON "vendor_payments"("organization_id", "vendor_id");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_payments_organization_id_payment_number_key" ON "vendor_payments"("organization_id", "payment_number");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_payments_organization_id_idempotency_key_key" ON "vendor_payments"("organization_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_payments_organization_id_id_key" ON "vendor_payments"("organization_id", "id");

-- CreateIndex
CREATE INDEX "vendor_payment_allocations_organization_id_bill_id_idx" ON "vendor_payment_allocations"("organization_id", "bill_id");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_payment_allocations_organization_id_payment_id_bill__key" ON "vendor_payment_allocations"("organization_id", "payment_id", "bill_id");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_payment_allocations_organization_id_id_key" ON "vendor_payment_allocations"("organization_id", "id");

-- CreateIndex
CREATE INDEX "expense_claims_organization_id_status_idx" ON "expense_claims"("organization_id", "status");

-- CreateIndex
CREATE INDEX "expense_claims_organization_id_claimant_member_id_idx" ON "expense_claims"("organization_id", "claimant_member_id");

-- CreateIndex
CREATE UNIQUE INDEX "expense_claims_organization_id_claim_number_key" ON "expense_claims"("organization_id", "claim_number");

-- CreateIndex
CREATE UNIQUE INDEX "expense_claims_organization_id_id_key" ON "expense_claims"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "expense_claim_lines_organization_id_claim_id_line_no_key" ON "expense_claim_lines"("organization_id", "claim_id", "line_no");

-- CreateIndex
CREATE UNIQUE INDEX "expense_claim_lines_organization_id_id_key" ON "expense_claim_lines"("organization_id", "id");

-- CreateIndex
CREATE INDEX "documents_organization_id_vendor_bill_id_category_idx" ON "documents"("organization_id", "vendor_bill_id", "category");

-- CreateIndex
CREATE INDEX "documents_organization_id_expense_claim_id_category_idx" ON "documents"("organization_id", "expense_claim_id", "category");

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_organization_id_vendor_bill_id_fkey" FOREIGN KEY ("organization_id", "vendor_bill_id") REFERENCES "vendor_bills"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_organization_id_expense_claim_id_fkey" FOREIGN KEY ("organization_id", "expense_claim_id") REFERENCES "expense_claims"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "vendor_bills" ADD CONSTRAINT "vendor_bills_organization_id_vendor_id_fkey" FOREIGN KEY ("organization_id", "vendor_id") REFERENCES "vendors"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "vendor_bills" ADD CONSTRAINT "vendor_bills_organization_id_purchase_order_id_fkey" FOREIGN KEY ("organization_id", "purchase_order_id") REFERENCES "purchase_orders"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "vendor_bills" ADD CONSTRAINT "vendor_bills_organization_id_project_id_fkey" FOREIGN KEY ("organization_id", "project_id") REFERENCES "projects"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "vendor_bills" ADD CONSTRAINT "vendor_bills_organization_id_journal_entry_id_fkey" FOREIGN KEY ("organization_id", "journal_entry_id") REFERENCES "journal_entries"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "vendor_bills" ADD CONSTRAINT "vendor_bills_organization_id_cancellation_journal_entry_id_fkey" FOREIGN KEY ("organization_id", "cancellation_journal_entry_id") REFERENCES "journal_entries"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "vendor_bills" ADD CONSTRAINT "vendor_bills_organization_id_created_by_member_id_fkey" FOREIGN KEY ("organization_id", "created_by_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "vendor_bills" ADD CONSTRAINT "vendor_bills_organization_id_cancelled_by_member_id_fkey" FOREIGN KEY ("organization_id", "cancelled_by_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "vendor_bill_lines" ADD CONSTRAINT "vendor_bill_lines_organization_id_bill_id_fkey" FOREIGN KEY ("organization_id", "bill_id") REFERENCES "vendor_bills"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "vendor_bill_lines" ADD CONSTRAINT "vendor_bill_lines_organization_id_order_line_id_fkey" FOREIGN KEY ("organization_id", "order_line_id") REFERENCES "purchase_order_lines"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "vendor_bill_lines" ADD CONSTRAINT "vendor_bill_lines_organization_id_item_id_fkey" FOREIGN KEY ("organization_id", "item_id") REFERENCES "inventory_items"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "vendor_bill_lines" ADD CONSTRAINT "vendor_bill_lines_organization_id_account_id_fkey" FOREIGN KEY ("organization_id", "account_id") REFERENCES "accounts"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "vendor_payments" ADD CONSTRAINT "vendor_payments_organization_id_vendor_id_fkey" FOREIGN KEY ("organization_id", "vendor_id") REFERENCES "vendors"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "vendor_payments" ADD CONSTRAINT "vendor_payments_organization_id_paid_from_account_id_fkey" FOREIGN KEY ("organization_id", "paid_from_account_id") REFERENCES "accounts"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "vendor_payments" ADD CONSTRAINT "vendor_payments_organization_id_vendor_bank_account_id_fkey" FOREIGN KEY ("organization_id", "vendor_bank_account_id") REFERENCES "vendor_bank_accounts"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "vendor_payments" ADD CONSTRAINT "vendor_payments_organization_id_journal_entry_id_fkey" FOREIGN KEY ("organization_id", "journal_entry_id") REFERENCES "journal_entries"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "vendor_payments" ADD CONSTRAINT "vendor_payments_organization_id_reversal_journal_entry_id_fkey" FOREIGN KEY ("organization_id", "reversal_journal_entry_id") REFERENCES "journal_entries"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "vendor_payments" ADD CONSTRAINT "vendor_payments_organization_id_created_by_member_id_fkey" FOREIGN KEY ("organization_id", "created_by_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "vendor_payments" ADD CONSTRAINT "vendor_payments_organization_id_paid_by_member_id_fkey" FOREIGN KEY ("organization_id", "paid_by_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "vendor_payments" ADD CONSTRAINT "vendor_payments_organization_id_reversed_by_member_id_fkey" FOREIGN KEY ("organization_id", "reversed_by_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "vendor_payment_allocations" ADD CONSTRAINT "vendor_payment_allocations_organization_id_payment_id_fkey" FOREIGN KEY ("organization_id", "payment_id") REFERENCES "vendor_payments"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "vendor_payment_allocations" ADD CONSTRAINT "vendor_payment_allocations_organization_id_bill_id_fkey" FOREIGN KEY ("organization_id", "bill_id") REFERENCES "vendor_bills"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "expense_claims" ADD CONSTRAINT "expense_claims_organization_id_project_id_fkey" FOREIGN KEY ("organization_id", "project_id") REFERENCES "projects"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "expense_claims" ADD CONSTRAINT "expense_claims_organization_id_claimant_member_id_fkey" FOREIGN KEY ("organization_id", "claimant_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "expense_claims" ADD CONSTRAINT "expense_claims_organization_id_reimbursed_by_member_id_fkey" FOREIGN KEY ("organization_id", "reimbursed_by_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "expense_claims" ADD CONSTRAINT "expense_claims_organization_id_paid_from_account_id_fkey" FOREIGN KEY ("organization_id", "paid_from_account_id") REFERENCES "accounts"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "expense_claims" ADD CONSTRAINT "expense_claims_organization_id_journal_entry_id_fkey" FOREIGN KEY ("organization_id", "journal_entry_id") REFERENCES "journal_entries"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "expense_claims" ADD CONSTRAINT "expense_claims_organization_id_reimbursement_journal_entry_fkey" FOREIGN KEY ("organization_id", "reimbursement_journal_entry_id") REFERENCES "journal_entries"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "expense_claim_lines" ADD CONSTRAINT "expense_claim_lines_organization_id_claim_id_fkey" FOREIGN KEY ("organization_id", "claim_id") REFERENCES "expense_claims"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ─── Security layer (hand-written) ───────────────────────────────────────────────
-- Phase 7.5 payables: vendor bills (against purchase orders or direct), vendor payments
-- and staff expense claims, all posted to the general ledger. Additive: six new tables,
-- five enums, two enum values each on document entity types and categories, two nullable
-- columns on documents, ten permissions. No existing data changes (the Owner role of each
-- existing organization receives the new permissions, as in earlier phases).
-- Enum values added above are compared as text below: a new enum value cannot be used as
-- an enum literal in the transaction that adds it.

-- 1. Tenant isolation (standard policy).
SELECT buildora_apply_tenant_rls('vendor_bills');
SELECT buildora_apply_tenant_rls('vendor_bill_lines');
SELECT buildora_apply_tenant_rls('vendor_payments');
SELECT buildora_apply_tenant_rls('vendor_payment_allocations');
SELECT buildora_apply_tenant_rls('expense_claims');
SELECT buildora_apply_tenant_rls('expense_claim_lines');

-- 2. Value checks.
ALTER TABLE vendor_bills
  ADD CONSTRAINT vendor_bills_amounts CHECK (
    taxable_value >= 0 AND gst_amount >= 0 AND total > 0 AND total = taxable_value + gst_amount
    AND tds_amount >= 0 AND payable_amount = total - tds_amount AND payable_amount > 0),
  ADD CONSTRAINT vendor_bills_tds CHECK (
    tds_rate >= 0 AND tds_rate <= 30 AND (tds_section IS NULL) = (tds_rate = 0)
    AND (tds_section IS NOT NULL OR tds_amount = 0)
    AND (tds_section IS NULL OR tds_section IN ('194C', '194J', '194I', '194H', '194Q', 'OTHER'))),
  ADD CONSTRAINT vendor_bills_paid CHECK (
    paid_amount >= 0 AND paid_amount <= payable_amount
    AND (status <> 'PAID' OR paid_amount = payable_amount)
    AND (status <> 'PARTIALLY_PAID' OR (paid_amount > 0 AND paid_amount < payable_amount))
    AND (status IN ('PARTIALLY_PAID', 'PAID') OR paid_amount = 0)),
  ADD CONSTRAINT vendor_bills_kind CHECK ((kind = 'PURCHASE_ORDER') = (purchase_order_id IS NOT NULL)),
  ADD CONSTRAINT vendor_bills_posted CHECK (
    (status IN ('POSTED', 'PARTIALLY_PAID', 'PAID') OR (status = 'CANCELLED' AND journal_entry_id IS NOT NULL))
      = (journal_entry_id IS NOT NULL)),
  ADD CONSTRAINT vendor_bills_cancelled CHECK (
    status <> 'CANCELLED' OR cancel_reason IS NOT NULL),
  ADD CONSTRAINT vendor_bills_cancel_journal CHECK (
    cancellation_journal_entry_id IS NULL OR (status = 'CANCELLED' AND journal_entry_id IS NOT NULL)),
  ADD CONSTRAINT vendor_bills_rejected CHECK (status <> 'REJECTED' OR rejection_reason IS NOT NULL),
  ADD CONSTRAINT vendor_bills_due CHECK (due_date IS NULL OR due_date >= invoice_date);
-- One bill per supplier invoice number (bills turned down or cancelled do not count).
CREATE UNIQUE INDEX vendor_bills_supplier_invoice_unique
  ON vendor_bills (organization_id, vendor_id, lower(supplier_invoice_number))
  WHERE status NOT IN ('REJECTED', 'CANCELLED');
ALTER TABLE vendor_bill_lines
  ADD CONSTRAINT vendor_bill_lines_shape CHECK (
    (order_line_id IS NOT NULL AND item_id IS NOT NULL AND quantity IS NOT NULL AND rate IS NOT NULL
       AND account_id IS NULL)
    OR (order_line_id IS NULL AND item_id IS NULL AND quantity IS NULL AND rate IS NULL
       AND account_id IS NOT NULL AND description IS NOT NULL)),
  ADD CONSTRAINT vendor_bill_lines_values CHECK (
    (quantity IS NULL OR quantity > 0) AND (rate IS NULL OR rate > 0)
    AND taxable_value > 0 AND gst_amount >= 0),
  ADD CONSTRAINT vendor_bill_lines_gst CHECK (gst_rate IN (0, 5, 12, 18, 28));

ALTER TABLE vendor_payments
  ADD CONSTRAINT vendor_payments_amount CHECK (amount > 0),
  ADD CONSTRAINT vendor_payments_paid CHECK (
    (status IN ('PAID', 'REVERSED'))
      = (payment_date IS NOT NULL AND journal_entry_id IS NOT NULL AND paid_by_member_id IS NOT NULL
         AND paid_at IS NOT NULL)),
  ADD CONSTRAINT vendor_payments_reversed CHECK (
    (status = 'REVERSED')
      = (reversal_journal_entry_id IS NOT NULL AND reversed_by_member_id IS NOT NULL)),
  ADD CONSTRAINT vendor_payments_reason CHECK (
    status NOT IN ('REJECTED', 'CANCELLED', 'REVERSED') OR status_reason IS NOT NULL),
  -- Four-eyes: the person who marked it paid does not reverse it.
  ADD CONSTRAINT vendor_payments_reverse_four_eyes CHECK (
    reversed_by_member_id IS NULL OR reversed_by_member_id <> paid_by_member_id);
ALTER TABLE vendor_payment_allocations
  ADD CONSTRAINT vendor_payment_allocations_amount CHECK (amount > 0);

ALTER TABLE expense_claims
  ADD CONSTRAINT expense_claims_total CHECK (total > 0),
  ADD CONSTRAINT expense_claims_posted CHECK (
    (status IN ('APPROVED', 'REIMBURSED')) = (journal_entry_id IS NOT NULL)),
  ADD CONSTRAINT expense_claims_reimbursed CHECK (
    (status = 'REIMBURSED')
      = (reimbursement_date IS NOT NULL AND reimbursement_mode IS NOT NULL
         AND paid_from_account_id IS NOT NULL AND reimbursed_by_member_id IS NOT NULL
         AND reimbursed_at IS NOT NULL AND reimbursement_journal_entry_id IS NOT NULL)),
  ADD CONSTRAINT expense_claims_rejected CHECK (status <> 'REJECTED' OR rejection_reason IS NOT NULL),
  -- Nobody reimburses their own claim.
  ADD CONSTRAINT expense_claims_reimburse_four_eyes CHECK (
    reimbursed_by_member_id IS NULL OR reimbursed_by_member_id <> claimant_member_id);
ALTER TABLE expense_claim_lines
  ADD CONSTRAINT expense_claim_lines_amount CHECK (amount > 0);

-- Files on bills and claims point at exactly their record.
ALTER TABLE documents
  DROP CONSTRAINT documents_category_entity,
  ADD CONSTRAINT documents_category_entity CHECK (
    (category::text = 'PAYMENT_PROOF' AND entity_type::text = 'PAYMENT') OR
    (category::text = 'ORGANIZATION_LOGO' AND entity_type::text = 'ORGANIZATION') OR
    (category::text = 'VENDOR_BILL_COPY' AND entity_type::text = 'VENDOR_BILL') OR
    (category::text = 'EXPENSE_RECEIPT' AND entity_type::text = 'EXPENSE_CLAIM')),
  ADD CONSTRAINT documents_vendor_bill_consistent CHECK (
    (entity_type::text = 'VENDOR_BILL') = (vendor_bill_id IS NOT NULL)),
  ADD CONSTRAINT documents_expense_claim_consistent CHECK (
    (entity_type::text = 'EXPENSE_CLAIM') = (expense_claim_id IS NOT NULL));

-- 3. Guards: only allowed status changes; what a document is about never changes; a
--    ledger link, once set, stays.
CREATE OR REPLACE FUNCTION buildora_vendor_bill_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT (
       (OLD.status = 'PENDING_APPROVAL' AND NEW.status IN ('POSTED', 'REJECTED', 'CANCELLED'))
    OR (OLD.status = 'POSTED' AND NEW.status IN ('POSTED', 'PARTIALLY_PAID', 'PAID', 'CANCELLED'))
    OR (OLD.status = 'PARTIALLY_PAID' AND NEW.status IN ('POSTED', 'PARTIALLY_PAID', 'PAID'))
    OR (OLD.status = 'PAID' AND NEW.status IN ('POSTED', 'PARTIALLY_PAID', 'PAID'))
  ) THEN
    RAISE EXCEPTION 'vendor bill % cannot go from % to %', OLD.bill_number, OLD.status, NEW.status
      USING ERRCODE = 'check_violation';
  END IF;
  IF (OLD.journal_entry_id IS NOT NULL AND NEW.journal_entry_id IS DISTINCT FROM OLD.journal_entry_id)
     OR (OLD.cancellation_journal_entry_id IS NOT NULL
         AND NEW.cancellation_journal_entry_id IS DISTINCT FROM OLD.cancellation_journal_entry_id) THEN
    RAISE EXCEPTION 'a vendor bill''s ledger entries cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.bill_number IS DISTINCT FROM OLD.bill_number
     OR NEW.kind IS DISTINCT FROM OLD.kind
     OR NEW.vendor_id IS DISTINCT FROM OLD.vendor_id
     OR NEW.supplier_invoice_number IS DISTINCT FROM OLD.supplier_invoice_number
     OR NEW.invoice_date IS DISTINCT FROM OLD.invoice_date
     OR NEW.due_date IS DISTINCT FROM OLD.due_date
     OR NEW.purchase_order_id IS DISTINCT FROM OLD.purchase_order_id
     OR NEW.project_id IS DISTINCT FROM OLD.project_id
     OR NEW.taxable_value IS DISTINCT FROM OLD.taxable_value
     OR NEW.gst_amount IS DISTINCT FROM OLD.gst_amount
     OR NEW.total IS DISTINCT FROM OLD.total
     OR NEW.tds_section IS DISTINCT FROM OLD.tds_section
     OR NEW.tds_rate IS DISTINCT FROM OLD.tds_rate
     OR NEW.tds_amount IS DISTINCT FROM OLD.tds_amount
     OR NEW.payable_amount IS DISTINCT FROM OLD.payable_amount
     OR NEW.approval_reason IS DISTINCT FROM OLD.approval_reason
     OR NEW.notes IS DISTINCT FROM OLD.notes
     OR NEW.created_by_member_id IS DISTINCT FROM OLD.created_by_member_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'a vendor bill cannot be edited' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER vendor_bills_guard
  BEFORE UPDATE ON vendor_bills
  FOR EACH ROW EXECUTE FUNCTION buildora_vendor_bill_guard();

CREATE OR REPLACE FUNCTION buildora_vendor_payment_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT (
       (OLD.status = 'PENDING_APPROVAL' AND NEW.status IN ('APPROVED', 'REJECTED', 'CANCELLED'))
    OR (OLD.status = 'APPROVED' AND NEW.status IN ('PAID', 'CANCELLED'))
    OR (OLD.status = 'PAID' AND NEW.status = 'REVERSED')
  ) THEN
    RAISE EXCEPTION 'vendor payment % cannot go from % to %', OLD.payment_number, OLD.status, NEW.status
      USING ERRCODE = 'check_violation';
  END IF;
  IF (OLD.payment_date IS NOT NULL AND NEW.payment_date IS DISTINCT FROM OLD.payment_date)
     OR (OLD.reference_number IS NOT NULL AND NEW.reference_number IS DISTINCT FROM OLD.reference_number)
     OR (OLD.journal_entry_id IS NOT NULL AND NEW.journal_entry_id IS DISTINCT FROM OLD.journal_entry_id)
     OR (OLD.paid_by_member_id IS NOT NULL AND NEW.paid_by_member_id IS DISTINCT FROM OLD.paid_by_member_id) THEN
    RAISE EXCEPTION 'a paid vendor payment cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.payment_number IS DISTINCT FROM OLD.payment_number
     OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
     OR NEW.vendor_id IS DISTINCT FROM OLD.vendor_id
     OR NEW.mode IS DISTINCT FROM OLD.mode
     OR NEW.paid_from_account_id IS DISTINCT FROM OLD.paid_from_account_id
     OR NEW.vendor_bank_account_id IS DISTINCT FROM OLD.vendor_bank_account_id
     OR NEW.amount IS DISTINCT FROM OLD.amount
     OR NEW.notes IS DISTINCT FROM OLD.notes
     OR NEW.created_by_member_id IS DISTINCT FROM OLD.created_by_member_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'a vendor payment cannot be edited' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER vendor_payments_guard
  BEFORE UPDATE ON vendor_payments
  FOR EACH ROW EXECUTE FUNCTION buildora_vendor_payment_guard();

CREATE OR REPLACE FUNCTION buildora_expense_claim_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT (
       (OLD.status = 'PENDING_APPROVAL' AND NEW.status IN ('APPROVED', 'REJECTED', 'CANCELLED'))
    OR (OLD.status = 'APPROVED' AND NEW.status = 'REIMBURSED')
  ) THEN
    RAISE EXCEPTION 'expense claim % cannot go from % to %', OLD.claim_number, OLD.status, NEW.status
      USING ERRCODE = 'check_violation';
  END IF;
  IF (OLD.journal_entry_id IS NOT NULL AND NEW.journal_entry_id IS DISTINCT FROM OLD.journal_entry_id) THEN
    RAISE EXCEPTION 'an expense claim''s ledger entry cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.claim_number IS DISTINCT FROM OLD.claim_number
     OR NEW.title IS DISTINCT FROM OLD.title
     OR NEW.project_id IS DISTINCT FROM OLD.project_id
     OR NEW.claimant_member_id IS DISTINCT FROM OLD.claimant_member_id
     OR NEW.total IS DISTINCT FROM OLD.total
     OR NEW.notes IS DISTINCT FROM OLD.notes
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'an expense claim cannot be edited' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER expense_claims_guard
  BEFORE UPDATE ON expense_claims
  FOR EACH ROW EXECUTE FUNCTION buildora_expense_claim_guard();

-- 4. Privileges: headers change status only (guards above); lines are written once.
GRANT SELECT, INSERT, UPDATE ON vendor_bills, vendor_payments, expense_claims TO buildora_app;
GRANT SELECT, INSERT ON vendor_bill_lines, vendor_payment_allocations, expense_claim_lines TO buildora_app;
REVOKE DELETE, TRUNCATE ON vendor_bills, vendor_bill_lines, vendor_payments,
  vendor_payment_allocations, expense_claims, expense_claim_lines FROM buildora_app;
REVOKE UPDATE ON vendor_bill_lines, vendor_payment_allocations, expense_claim_lines FROM buildora_app;

-- 5. Existing organizations: give their Owner role the new permissions (the Owner role
--    holds every permission and cannot be edited). Other roles of existing organizations
--    are left as their owners configured them; new organizations get the role templates.
--    Catalogue rows are inserted here so the foreign key holds before the reference seed
--    runs. FORCE is lifted for this ONE atomic block and restored before it ends (same
--    pattern as 20261231090000_vendors_contractors).
INSERT INTO permissions (key, module, description, is_sensitive) VALUES
  ('finance.expense.reimburse', 'finance', 'Reimburse approved expense claims', true),
  ('finance.bill.view', 'finance', 'View vendor bills', false),
  ('finance.bill.create', 'finance', 'Enter vendor bills', false),
  ('finance.bill.approve', 'finance', 'Approve vendor bills that differ from the order', true),
  ('finance.bill.cancel', 'finance', 'Cancel posted vendor bills', true),
  ('finance.vendor_payment.view', 'finance', 'View vendor payments', false),
  ('finance.vendor_payment.create', 'finance', 'Prepare vendor payments', false),
  ('finance.vendor_payment.approve', 'finance', 'Approve vendor payments', true),
  ('finance.vendor_payment.pay', 'finance', 'Mark approved vendor payments as paid', true),
  ('finance.vendor_payment.reverse', 'finance', 'Reverse paid vendor payments', true)
ON CONFLICT (key) DO NOTHING;

DO $$
BEGIN
  ALTER TABLE roles NO FORCE ROW LEVEL SECURITY;
  ALTER TABLE role_permissions NO FORCE ROW LEVEL SECURITY;

  INSERT INTO role_permissions (organization_id, role_id, permission_key)
  SELECT r.organization_id, r.id, p.key
  FROM roles r
  CROSS JOIN (VALUES
    ('finance.expense.reimburse'), ('finance.bill.view'), ('finance.bill.create'),
    ('finance.bill.approve'), ('finance.bill.cancel'), ('finance.vendor_payment.view'),
    ('finance.vendor_payment.create'), ('finance.vendor_payment.approve'),
    ('finance.vendor_payment.pay'), ('finance.vendor_payment.reverse')) AS p(key)
  WHERE r.system_key = 'ORG_OWNER'
  ON CONFLICT DO NOTHING;

  ALTER TABLE roles FORCE ROW LEVEL SECURITY;
  ALTER TABLE role_permissions FORCE ROW LEVEL SECURITY;
END $$;
