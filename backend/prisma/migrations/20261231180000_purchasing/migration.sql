-- CreateEnum
CREATE TYPE "PurchaseRequestStatus" AS ENUM ('PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'CANCELLED', 'CLOSED');

-- CreateEnum
CREATE TYPE "QuotationStatus" AS ENUM ('ACTIVE', 'ORDERED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PurchaseOrderStatus" AS ENUM ('PENDING_APPROVAL', 'APPROVED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'REJECTED', 'CANCELLED', 'CLOSED');

-- AlterTable
ALTER TABLE "stock_document_lines" ADD COLUMN     "purchase_order_line_id" UUID,
ADD COLUMN     "rejected_quantity" DECIMAL(18,3);

-- AlterTable
ALTER TABLE "stock_documents" ADD COLUMN     "delivery_note" VARCHAR(50),
ADD COLUMN     "purchase_order_id" UUID;

-- CreateTable
CREATE TABLE "purchase_requests" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "request_number" VARCHAR(20) NOT NULL,
    "status" "PurchaseRequestStatus" NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "project_id" UUID,
    "needed_by" DATE,
    "notes" VARCHAR(500),
    "estimated_amount" DECIMAL(18,2) NOT NULL,
    "requested_by_member_id" UUID NOT NULL,
    "decided_at" TIMESTAMPTZ(3),
    "rejection_reason" VARCHAR(500),
    "closed_reason" VARCHAR(300),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "purchase_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_request_lines" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "item_id" UUID NOT NULL,
    "quantity" DECIMAL(18,3) NOT NULL,
    "estimated_rate" DECIMAL(18,4),

    CONSTRAINT "purchase_request_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_quotations" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "quotation_number" VARCHAR(20) NOT NULL,
    "request_id" UUID NOT NULL,
    "vendor_id" UUID NOT NULL,
    "status" "QuotationStatus" NOT NULL,
    "vendor_reference" VARCHAR(50),
    "quotation_date" DATE NOT NULL,
    "valid_until" DATE,
    "delivery_days" INTEGER,
    "notes" VARCHAR(500),
    "taxable_value" DECIMAL(18,2) NOT NULL,
    "gst_amount" DECIMAL(18,2) NOT NULL,
    "total" DECIMAL(18,2) NOT NULL,
    "created_by_member_id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "vendor_quotations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_quotation_lines" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "quotation_id" UUID NOT NULL,
    "request_line_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "quantity" DECIMAL(18,3) NOT NULL,
    "rate" DECIMAL(18,4) NOT NULL,
    "gst_rate" DECIMAL(5,2) NOT NULL,
    "taxable_value" DECIMAL(18,2) NOT NULL,
    "gst_amount" DECIMAL(18,2) NOT NULL,

    CONSTRAINT "vendor_quotation_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_orders" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "po_number" VARCHAR(20) NOT NULL,
    "status" "PurchaseOrderStatus" NOT NULL,
    "vendor_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "quotation_id" UUID,
    "warehouse_id" UUID NOT NULL,
    "project_id" UUID,
    "order_date" DATE NOT NULL,
    "expected_date" DATE,
    "payment_terms" VARCHAR(200),
    "notes" VARCHAR(500),
    "taxable_value" DECIMAL(18,2) NOT NULL,
    "gst_amount" DECIMAL(18,2) NOT NULL,
    "total" DECIMAL(18,2) NOT NULL,
    "issued_at" TIMESTAMPTZ(3),
    "created_by_member_id" UUID NOT NULL,
    "decided_at" TIMESTAMPTZ(3),
    "rejection_reason" VARCHAR(500),
    "closed_reason" VARCHAR(300),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "purchase_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_order_lines" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "request_line_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "quantity" DECIMAL(18,3) NOT NULL,
    "rate" DECIMAL(18,4) NOT NULL,
    "gst_rate" DECIMAL(5,2) NOT NULL,
    "taxable_value" DECIMAL(18,2) NOT NULL,
    "gst_amount" DECIMAL(18,2) NOT NULL,

    CONSTRAINT "purchase_order_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "purchase_requests_organization_id_status_idx" ON "purchase_requests"("organization_id", "status");

-- CreateIndex
CREATE INDEX "purchase_requests_organization_id_project_id_idx" ON "purchase_requests"("organization_id", "project_id");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_requests_organization_id_request_number_key" ON "purchase_requests"("organization_id", "request_number");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_requests_organization_id_id_key" ON "purchase_requests"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_request_lines_organization_id_request_id_line_no_key" ON "purchase_request_lines"("organization_id", "request_id", "line_no");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_request_lines_organization_id_request_id_item_id_key" ON "purchase_request_lines"("organization_id", "request_id", "item_id");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_request_lines_organization_id_id_key" ON "purchase_request_lines"("organization_id", "id");

-- CreateIndex
CREATE INDEX "vendor_quotations_organization_id_request_id_idx" ON "vendor_quotations"("organization_id", "request_id");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_quotations_organization_id_quotation_number_key" ON "vendor_quotations"("organization_id", "quotation_number");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_quotations_organization_id_id_key" ON "vendor_quotations"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_quotation_lines_organization_id_quotation_id_request_key" ON "vendor_quotation_lines"("organization_id", "quotation_id", "request_line_id");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_quotation_lines_organization_id_id_key" ON "vendor_quotation_lines"("organization_id", "id");

-- CreateIndex
CREATE INDEX "purchase_orders_organization_id_status_idx" ON "purchase_orders"("organization_id", "status");

-- CreateIndex
CREATE INDEX "purchase_orders_organization_id_request_id_idx" ON "purchase_orders"("organization_id", "request_id");

-- CreateIndex
CREATE INDEX "purchase_orders_organization_id_vendor_id_idx" ON "purchase_orders"("organization_id", "vendor_id");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_orders_organization_id_po_number_key" ON "purchase_orders"("organization_id", "po_number");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_orders_organization_id_id_key" ON "purchase_orders"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_order_lines_organization_id_order_id_line_no_key" ON "purchase_order_lines"("organization_id", "order_id", "line_no");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_order_lines_organization_id_order_id_request_line__key" ON "purchase_order_lines"("organization_id", "order_id", "request_line_id");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_order_lines_organization_id_id_key" ON "purchase_order_lines"("organization_id", "id");

-- CreateIndex
CREATE INDEX "stock_documents_organization_id_purchase_order_id_idx" ON "stock_documents"("organization_id", "purchase_order_id");

-- AddForeignKey
ALTER TABLE "stock_documents" ADD CONSTRAINT "stock_documents_organization_id_purchase_order_id_fkey" FOREIGN KEY ("organization_id", "purchase_order_id") REFERENCES "purchase_orders"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_document_lines" ADD CONSTRAINT "stock_document_lines_organization_id_purchase_order_line_i_fkey" FOREIGN KEY ("organization_id", "purchase_order_line_id") REFERENCES "purchase_order_lines"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "purchase_requests" ADD CONSTRAINT "purchase_requests_organization_id_warehouse_id_fkey" FOREIGN KEY ("organization_id", "warehouse_id") REFERENCES "warehouses"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "purchase_requests" ADD CONSTRAINT "purchase_requests_organization_id_project_id_fkey" FOREIGN KEY ("organization_id", "project_id") REFERENCES "projects"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "purchase_requests" ADD CONSTRAINT "purchase_requests_organization_id_requested_by_member_id_fkey" FOREIGN KEY ("organization_id", "requested_by_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "purchase_request_lines" ADD CONSTRAINT "purchase_request_lines_organization_id_request_id_fkey" FOREIGN KEY ("organization_id", "request_id") REFERENCES "purchase_requests"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "purchase_request_lines" ADD CONSTRAINT "purchase_request_lines_organization_id_item_id_fkey" FOREIGN KEY ("organization_id", "item_id") REFERENCES "inventory_items"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "vendor_quotations" ADD CONSTRAINT "vendor_quotations_organization_id_request_id_fkey" FOREIGN KEY ("organization_id", "request_id") REFERENCES "purchase_requests"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "vendor_quotations" ADD CONSTRAINT "vendor_quotations_organization_id_vendor_id_fkey" FOREIGN KEY ("organization_id", "vendor_id") REFERENCES "vendors"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "vendor_quotations" ADD CONSTRAINT "vendor_quotations_organization_id_created_by_member_id_fkey" FOREIGN KEY ("organization_id", "created_by_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "vendor_quotation_lines" ADD CONSTRAINT "vendor_quotation_lines_organization_id_quotation_id_fkey" FOREIGN KEY ("organization_id", "quotation_id") REFERENCES "vendor_quotations"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "vendor_quotation_lines" ADD CONSTRAINT "vendor_quotation_lines_organization_id_request_line_id_fkey" FOREIGN KEY ("organization_id", "request_line_id") REFERENCES "purchase_request_lines"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "vendor_quotation_lines" ADD CONSTRAINT "vendor_quotation_lines_organization_id_item_id_fkey" FOREIGN KEY ("organization_id", "item_id") REFERENCES "inventory_items"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_organization_id_vendor_id_fkey" FOREIGN KEY ("organization_id", "vendor_id") REFERENCES "vendors"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_organization_id_request_id_fkey" FOREIGN KEY ("organization_id", "request_id") REFERENCES "purchase_requests"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_organization_id_quotation_id_fkey" FOREIGN KEY ("organization_id", "quotation_id") REFERENCES "vendor_quotations"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_organization_id_warehouse_id_fkey" FOREIGN KEY ("organization_id", "warehouse_id") REFERENCES "warehouses"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_organization_id_project_id_fkey" FOREIGN KEY ("organization_id", "project_id") REFERENCES "projects"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_organization_id_created_by_member_id_fkey" FOREIGN KEY ("organization_id", "created_by_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_organization_id_order_id_fkey" FOREIGN KEY ("organization_id", "order_id") REFERENCES "purchase_orders"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_organization_id_request_line_id_fkey" FOREIGN KEY ("organization_id", "request_line_id") REFERENCES "purchase_request_lines"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_organization_id_item_id_fkey" FOREIGN KEY ("organization_id", "item_id") REFERENCES "inventory_items"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ─── Security layer (hand-written) ───────────────────────────────────────────────
-- Phase 7.4 purchasing: purchase requests, supplier quotations, purchase orders, and
-- goods receipts as stock documents of type RECEIPT. Additive: six new tables, three
-- enums, four nullable columns on stock documents/lines; no existing data changes.

-- 1. Tenant isolation (standard policy).
SELECT buildora_apply_tenant_rls('purchase_requests');
SELECT buildora_apply_tenant_rls('purchase_request_lines');
SELECT buildora_apply_tenant_rls('vendor_quotations');
SELECT buildora_apply_tenant_rls('vendor_quotation_lines');
SELECT buildora_apply_tenant_rls('purchase_orders');
SELECT buildora_apply_tenant_rls('purchase_order_lines');

-- 2. Value checks.
ALTER TABLE purchase_requests
  ADD CONSTRAINT purchase_requests_amount CHECK (estimated_amount >= 0),
  ADD CONSTRAINT purchase_requests_rejected CHECK (status <> 'REJECTED' OR rejection_reason IS NOT NULL),
  ADD CONSTRAINT purchase_requests_closed CHECK (status <> 'CLOSED' OR closed_reason IS NOT NULL);
ALTER TABLE purchase_request_lines
  ADD CONSTRAINT purchase_request_lines_quantity CHECK (quantity > 0),
  ADD CONSTRAINT purchase_request_lines_rate CHECK (estimated_rate IS NULL OR estimated_rate >= 0);
ALTER TABLE vendor_quotations
  ADD CONSTRAINT vendor_quotations_amounts CHECK (taxable_value >= 0 AND gst_amount >= 0 AND total = taxable_value + gst_amount),
  ADD CONSTRAINT vendor_quotations_delivery CHECK (delivery_days IS NULL OR delivery_days BETWEEN 0 AND 365);
ALTER TABLE vendor_quotation_lines
  ADD CONSTRAINT vendor_quotation_lines_values CHECK (quantity > 0 AND rate > 0 AND taxable_value >= 0 AND gst_amount >= 0),
  ADD CONSTRAINT vendor_quotation_lines_gst CHECK (gst_rate IN (0, 5, 12, 18, 28));
ALTER TABLE purchase_orders
  ADD CONSTRAINT purchase_orders_amounts CHECK (taxable_value >= 0 AND gst_amount >= 0 AND total = taxable_value + gst_amount),
  ADD CONSTRAINT purchase_orders_rejected CHECK (status <> 'REJECTED' OR rejection_reason IS NOT NULL),
  ADD CONSTRAINT purchase_orders_closed CHECK (status NOT IN ('CANCELLED', 'CLOSED') OR closed_reason IS NOT NULL);
ALTER TABLE purchase_order_lines
  ADD CONSTRAINT purchase_order_lines_values CHECK (quantity > 0 AND rate > 0 AND taxable_value >= 0 AND gst_amount >= 0),
  ADD CONSTRAINT purchase_order_lines_gst CHECK (gst_rate IN (0, 5, 12, 18, 28));
-- A goods receipt always names its purchase order (and only receipts do).
ALTER TABLE stock_documents
  ADD CONSTRAINT stock_documents_receipt_order CHECK ((type = 'RECEIPT') = (purchase_order_id IS NOT NULL));
ALTER TABLE stock_document_lines
  ADD CONSTRAINT stock_document_lines_rejected CHECK (rejected_quantity IS NULL OR rejected_quantity >= 0);

-- 3. Guards: only allowed status changes; what a document is about never changes.
CREATE OR REPLACE FUNCTION buildora_purchase_request_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT (
       (OLD.status = 'PENDING_APPROVAL' AND NEW.status IN ('PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'CANCELLED'))
    OR (OLD.status = 'APPROVED' AND NEW.status IN ('APPROVED', 'CLOSED'))
  ) THEN
    RAISE EXCEPTION 'purchase request % cannot go from % to %', OLD.request_number, OLD.status, NEW.status
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.request_number IS DISTINCT FROM OLD.request_number
     OR NEW.warehouse_id IS DISTINCT FROM OLD.warehouse_id
     OR NEW.project_id IS DISTINCT FROM OLD.project_id
     OR NEW.needed_by IS DISTINCT FROM OLD.needed_by
     OR NEW.notes IS DISTINCT FROM OLD.notes
     OR NEW.estimated_amount IS DISTINCT FROM OLD.estimated_amount
     OR NEW.requested_by_member_id IS DISTINCT FROM OLD.requested_by_member_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'a purchase request cannot be edited' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER purchase_requests_guard
  BEFORE UPDATE ON purchase_requests
  FOR EACH ROW EXECUTE FUNCTION buildora_purchase_request_guard();

CREATE OR REPLACE FUNCTION buildora_vendor_quotation_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT (OLD.status = 'ACTIVE' AND NEW.status IN ('ORDERED', 'CANCELLED')) THEN
    RAISE EXCEPTION 'quotation % cannot go from % to %', OLD.quotation_number, OLD.status, NEW.status
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.quotation_number IS DISTINCT FROM OLD.quotation_number
     OR NEW.request_id IS DISTINCT FROM OLD.request_id
     OR NEW.vendor_id IS DISTINCT FROM OLD.vendor_id
     OR NEW.vendor_reference IS DISTINCT FROM OLD.vendor_reference
     OR NEW.quotation_date IS DISTINCT FROM OLD.quotation_date
     OR NEW.valid_until IS DISTINCT FROM OLD.valid_until
     OR NEW.delivery_days IS DISTINCT FROM OLD.delivery_days
     OR NEW.taxable_value IS DISTINCT FROM OLD.taxable_value
     OR NEW.gst_amount IS DISTINCT FROM OLD.gst_amount
     OR NEW.total IS DISTINCT FROM OLD.total
     OR NEW.created_by_member_id IS DISTINCT FROM OLD.created_by_member_id THEN
    RAISE EXCEPTION 'a quotation cannot be edited' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER vendor_quotations_guard
  BEFORE UPDATE ON vendor_quotations
  FOR EACH ROW EXECUTE FUNCTION buildora_vendor_quotation_guard();

CREATE OR REPLACE FUNCTION buildora_purchase_order_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT (
       (OLD.status = 'PENDING_APPROVAL' AND NEW.status IN ('PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'CANCELLED'))
    OR (OLD.status = 'APPROVED' AND NEW.status IN ('APPROVED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED'))
    OR (OLD.status = 'PARTIALLY_RECEIVED' AND NEW.status IN ('PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED'))
  ) THEN
    RAISE EXCEPTION 'purchase order % cannot go from % to %', OLD.po_number, OLD.status, NEW.status
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.issued_at IS NOT NULL AND NEW.issued_at IS DISTINCT FROM OLD.issued_at THEN
    RAISE EXCEPTION 'a purchase order is sent once' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.po_number IS DISTINCT FROM OLD.po_number
     OR NEW.vendor_id IS DISTINCT FROM OLD.vendor_id
     OR NEW.request_id IS DISTINCT FROM OLD.request_id
     OR NEW.quotation_id IS DISTINCT FROM OLD.quotation_id
     OR NEW.warehouse_id IS DISTINCT FROM OLD.warehouse_id
     OR NEW.project_id IS DISTINCT FROM OLD.project_id
     OR NEW.order_date IS DISTINCT FROM OLD.order_date
     OR NEW.expected_date IS DISTINCT FROM OLD.expected_date
     OR NEW.payment_terms IS DISTINCT FROM OLD.payment_terms
     OR NEW.notes IS DISTINCT FROM OLD.notes
     OR NEW.taxable_value IS DISTINCT FROM OLD.taxable_value
     OR NEW.gst_amount IS DISTINCT FROM OLD.gst_amount
     OR NEW.total IS DISTINCT FROM OLD.total
     OR NEW.created_by_member_id IS DISTINCT FROM OLD.created_by_member_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'a purchase order cannot be edited' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER purchase_orders_guard
  BEFORE UPDATE ON purchase_orders
  FOR EACH ROW EXECUTE FUNCTION buildora_purchase_order_guard();

-- Stock documents: the purchase order and delivery note of a receipt are frozen too.
CREATE OR REPLACE FUNCTION buildora_stock_document_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'PENDING_APPROVAL' THEN
    RAISE EXCEPTION 'stock document % is % and cannot change', OLD.document_number, OLD.status
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.document_number IS DISTINCT FROM OLD.document_number
     OR NEW.type IS DISTINCT FROM OLD.type
     OR NEW.document_date IS DISTINCT FROM OLD.document_date
     OR NEW.warehouse_id IS DISTINCT FROM OLD.warehouse_id
     OR NEW.to_warehouse_id IS DISTINCT FROM OLD.to_warehouse_id
     OR NEW.project_id IS DISTINCT FROM OLD.project_id
     OR NEW.reason IS DISTINCT FROM OLD.reason
     OR NEW.notes IS DISTINCT FROM OLD.notes
     OR NEW.purchase_order_id IS DISTINCT FROM OLD.purchase_order_id
     OR NEW.delivery_note IS DISTINCT FROM OLD.delivery_note
     OR NEW.requested_by_member_id IS DISTINCT FROM OLD.requested_by_member_id THEN
    RAISE EXCEPTION 'a stock document''s movement cannot be edited' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

-- 4. Privileges: headers change status only (guards above); lines are written once.
GRANT SELECT, INSERT, UPDATE ON purchase_requests, vendor_quotations, purchase_orders TO buildora_app;
GRANT SELECT, INSERT ON purchase_request_lines, vendor_quotation_lines, purchase_order_lines TO buildora_app;
REVOKE DELETE, TRUNCATE ON purchase_requests, purchase_request_lines, vendor_quotations,
  vendor_quotation_lines, purchase_orders, purchase_order_lines FROM buildora_app;
REVOKE UPDATE ON purchase_request_lines, vendor_quotation_lines, purchase_order_lines FROM buildora_app;
