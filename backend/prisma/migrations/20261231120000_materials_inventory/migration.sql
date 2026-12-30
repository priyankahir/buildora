-- Phase 7.2: materials inventory — items, warehouses, stock documents, stock ledger and
-- balances. Additive only: six new tables and three enums; nothing existing changes.
-- Rollback: a forward migration dropping these tables (no other table refers to them).

-- CreateEnum
CREATE TYPE "StockDocumentType" AS ENUM ('ISSUE', 'RETURN', 'TRANSFER', 'ADJUSTMENT', 'RECEIPT');

-- CreateEnum
CREATE TYPE "StockDocumentStatus" AS ENUM ('PENDING_APPROVAL', 'POSTED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "StockTransactionType" AS ENUM ('RECEIPT', 'ISSUE', 'RETURN', 'TRANSFER_OUT', 'TRANSFER_IN', 'ADJUSTMENT');

-- CreateTable
CREATE TABLE "inventory_items" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "item_code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(150) NOT NULL,
    "category" VARCHAR(100),
    "unit" VARCHAR(10) NOT NULL,
    "reorder_level" DECIMAL(18,3),
    "description" VARCHAR(500),
    "archived_at" TIMESTAMPTZ(3),
    "created_by_member_id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "inventory_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "warehouses" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "project_id" UUID,
    "address" VARCHAR(300),
    "archived_at" TIMESTAMPTZ(3),
    "created_by_member_id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "warehouses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_documents" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "document_number" VARCHAR(20) NOT NULL,
    "type" "StockDocumentType" NOT NULL,
    "status" "StockDocumentStatus" NOT NULL,
    "document_date" DATE NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "to_warehouse_id" UUID,
    "project_id" UUID,
    "reason" VARCHAR(20),
    "notes" VARCHAR(500),
    "total_value" DECIMAL(18,2),
    "requested_by_member_id" UUID NOT NULL,
    "decided_by_member_id" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "rejection_reason" VARCHAR(300),
    "posted_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "stock_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_document_lines" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "item_id" UUID NOT NULL,
    "quantity" DECIMAL(18,3) NOT NULL,
    "direction" VARCHAR(3) NOT NULL,
    "unit_cost" DECIMAL(18,4),
    "value" DECIMAL(18,2),

    CONSTRAINT "stock_document_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_transactions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "line_id" UUID NOT NULL,
    "type" "StockTransactionType" NOT NULL,
    "quantity" DECIMAL(18,3) NOT NULL,
    "unit_cost" DECIMAL(18,4) NOT NULL,
    "value" DECIMAL(18,2) NOT NULL,
    "balance_after" DECIMAL(18,3) NOT NULL,
    "project_id" UUID,
    "created_by_member_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_balances" (
    "organization_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "quantity" DECIMAL(18,3) NOT NULL DEFAULT 0,
    "value" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "stock_balances_pkey" PRIMARY KEY ("organization_id","warehouse_id","item_id")
);

-- CreateIndex
CREATE INDEX "inventory_items_organization_id_archived_at_idx" ON "inventory_items"("organization_id", "archived_at");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_items_organization_id_item_code_key" ON "inventory_items"("organization_id", "item_code");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_items_organization_id_id_key" ON "inventory_items"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "warehouses_organization_id_code_key" ON "warehouses"("organization_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "warehouses_organization_id_id_key" ON "warehouses"("organization_id", "id");

-- CreateIndex
CREATE INDEX "stock_documents_organization_id_type_status_idx" ON "stock_documents"("organization_id", "type", "status");

-- CreateIndex
CREATE INDEX "stock_documents_organization_id_project_id_idx" ON "stock_documents"("organization_id", "project_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_documents_organization_id_document_number_key" ON "stock_documents"("organization_id", "document_number");

-- CreateIndex
CREATE UNIQUE INDEX "stock_documents_organization_id_id_key" ON "stock_documents"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_document_lines_organization_id_document_id_line_no_key" ON "stock_document_lines"("organization_id", "document_id", "line_no");

-- CreateIndex
CREATE UNIQUE INDEX "stock_document_lines_organization_id_id_key" ON "stock_document_lines"("organization_id", "id");

-- CreateIndex
CREATE INDEX "stock_transactions_organization_id_warehouse_id_item_id_cre_idx" ON "stock_transactions"("organization_id", "warehouse_id", "item_id", "created_at");

-- CreateIndex
CREATE INDEX "stock_transactions_organization_id_item_id_created_at_idx" ON "stock_transactions"("organization_id", "item_id", "created_at");

-- CreateIndex
CREATE INDEX "stock_transactions_organization_id_project_id_item_id_idx" ON "stock_transactions"("organization_id", "project_id", "item_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_transactions_organization_id_id_key" ON "stock_transactions"("organization_id", "id");

-- CreateIndex
CREATE INDEX "stock_balances_organization_id_item_id_idx" ON "stock_balances"("organization_id", "item_id");

-- AddForeignKey
ALTER TABLE "inventory_items" ADD CONSTRAINT "inventory_items_organization_id_created_by_member_id_fkey" FOREIGN KEY ("organization_id", "created_by_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "warehouses" ADD CONSTRAINT "warehouses_organization_id_project_id_fkey" FOREIGN KEY ("organization_id", "project_id") REFERENCES "projects"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "warehouses" ADD CONSTRAINT "warehouses_organization_id_created_by_member_id_fkey" FOREIGN KEY ("organization_id", "created_by_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_documents" ADD CONSTRAINT "stock_documents_organization_id_warehouse_id_fkey" FOREIGN KEY ("organization_id", "warehouse_id") REFERENCES "warehouses"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_documents" ADD CONSTRAINT "stock_documents_organization_id_to_warehouse_id_fkey" FOREIGN KEY ("organization_id", "to_warehouse_id") REFERENCES "warehouses"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_documents" ADD CONSTRAINT "stock_documents_organization_id_project_id_fkey" FOREIGN KEY ("organization_id", "project_id") REFERENCES "projects"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_documents" ADD CONSTRAINT "stock_documents_organization_id_requested_by_member_id_fkey" FOREIGN KEY ("organization_id", "requested_by_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_documents" ADD CONSTRAINT "stock_documents_organization_id_decided_by_member_id_fkey" FOREIGN KEY ("organization_id", "decided_by_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_document_lines" ADD CONSTRAINT "stock_document_lines_organization_id_document_id_fkey" FOREIGN KEY ("organization_id", "document_id") REFERENCES "stock_documents"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_document_lines" ADD CONSTRAINT "stock_document_lines_organization_id_item_id_fkey" FOREIGN KEY ("organization_id", "item_id") REFERENCES "inventory_items"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_transactions" ADD CONSTRAINT "stock_transactions_organization_id_warehouse_id_fkey" FOREIGN KEY ("organization_id", "warehouse_id") REFERENCES "warehouses"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_transactions" ADD CONSTRAINT "stock_transactions_organization_id_item_id_fkey" FOREIGN KEY ("organization_id", "item_id") REFERENCES "inventory_items"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_transactions" ADD CONSTRAINT "stock_transactions_organization_id_document_id_fkey" FOREIGN KEY ("organization_id", "document_id") REFERENCES "stock_documents"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_transactions" ADD CONSTRAINT "stock_transactions_organization_id_line_id_fkey" FOREIGN KEY ("organization_id", "line_id") REFERENCES "stock_document_lines"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_transactions" ADD CONSTRAINT "stock_transactions_organization_id_project_id_fkey" FOREIGN KEY ("organization_id", "project_id") REFERENCES "projects"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_transactions" ADD CONSTRAINT "stock_transactions_organization_id_created_by_member_id_fkey" FOREIGN KEY ("organization_id", "created_by_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_balances" ADD CONSTRAINT "stock_balances_organization_id_warehouse_id_fkey" FOREIGN KEY ("organization_id", "warehouse_id") REFERENCES "warehouses"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "stock_balances" ADD CONSTRAINT "stock_balances_organization_id_item_id_fkey" FOREIGN KEY ("organization_id", "item_id") REFERENCES "inventory_items"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ═══════════════════════════════════════════════════════════════════════════════
-- SECURITY & INTEGRITY LAYER (hand-written)
-- ═══════════════════════════════════════════════════════════════════════════════

-- 1. Tenant isolation on every new table.
SELECT buildora_apply_tenant_rls('inventory_items');
SELECT buildora_apply_tenant_rls('warehouses');
SELECT buildora_apply_tenant_rls('stock_documents');
SELECT buildora_apply_tenant_rls('stock_document_lines');
SELECT buildora_apply_tenant_rls('stock_transactions');
SELECT buildora_apply_tenant_rls('stock_balances');

-- 2. Data rules the database enforces whatever the application does.
ALTER TABLE inventory_items
  ADD CONSTRAINT inventory_items_name_not_blank CHECK (btrim(name) <> ''),
  ADD CONSTRAINT inventory_items_unit_known CHECK (unit IN ('NOS', 'KG', 'TONNE', 'BAG', 'CUM',
    'CFT', 'SQM', 'SQFT', 'RMT', 'LTR', 'BOX', 'SET', 'BUNDLE', 'ROLL', 'TRIP')),
  ADD CONSTRAINT inventory_items_reorder_level_non_negative CHECK (
    reorder_level IS NULL OR reorder_level >= 0);
-- One active item per name (ignoring case): two "Cement OPC 53" items split the stock.
CREATE UNIQUE INDEX inventory_items_active_name_key ON inventory_items (organization_id, lower(name))
  WHERE archived_at IS NULL;

ALTER TABLE warehouses
  ADD CONSTRAINT warehouses_name_not_blank CHECK (btrim(name) <> ''),
  ADD CONSTRAINT warehouses_code_format CHECK (code ~ '^[A-Z0-9][A-Z0-9-]{0,19}$');

ALTER TABLE stock_documents
  ADD CONSTRAINT stock_documents_transfer_shape CHECK (
    (type = 'TRANSFER') = (to_warehouse_id IS NOT NULL)
    AND (to_warehouse_id IS NULL OR to_warehouse_id <> warehouse_id)),
  ADD CONSTRAINT stock_documents_project_shape CHECK (
    (type IN ('ISSUE', 'RETURN')) <= (project_id IS NOT NULL)),
  ADD CONSTRAINT stock_documents_adjustment_reason CHECK (
    (type = 'ADJUSTMENT') = (reason IS NOT NULL)),
  ADD CONSTRAINT stock_documents_pending_only_adjustments CHECK (
    status <> 'PENDING_APPROVAL' OR type = 'ADJUSTMENT'),
  ADD CONSTRAINT stock_documents_posted_consistent CHECK (
    (status = 'POSTED') = (posted_at IS NOT NULL AND total_value IS NOT NULL)),
  ADD CONSTRAINT stock_documents_decided_consistent CHECK (
    (decided_by_member_id IS NULL) = (decided_at IS NULL)),
  ADD CONSTRAINT stock_documents_rejected_needs_reason CHECK (
    status <> 'REJECTED' OR (rejection_reason IS NOT NULL AND btrim(rejection_reason) <> '')),
  -- Four-eyes: an adjustment is approved or rejected by someone other than its requester.
  ADD CONSTRAINT stock_documents_four_eyes CHECK (
    type <> 'ADJUSTMENT' OR status NOT IN ('POSTED', 'REJECTED')
    OR (decided_by_member_id IS NOT NULL AND decided_by_member_id <> requested_by_member_id));

ALTER TABLE stock_document_lines
  ADD CONSTRAINT stock_document_lines_quantity_positive CHECK (quantity > 0),
  ADD CONSTRAINT stock_document_lines_direction CHECK (direction IN ('IN', 'OUT')),
  ADD CONSTRAINT stock_document_lines_cost_non_negative CHECK (unit_cost IS NULL OR unit_cost >= 0),
  ADD CONSTRAINT stock_document_lines_line_no_positive CHECK (line_no >= 1);

ALTER TABLE stock_transactions
  ADD CONSTRAINT stock_transactions_quantity_sign CHECK (
    quantity <> 0
    AND (type NOT IN ('RECEIPT', 'RETURN', 'TRANSFER_IN') OR quantity > 0)
    AND (type NOT IN ('ISSUE', 'TRANSFER_OUT') OR quantity < 0)),
  ADD CONSTRAINT stock_transactions_value_sign CHECK (value = 0 OR sign(value) = sign(quantity)),
  ADD CONSTRAINT stock_transactions_cost_non_negative CHECK (unit_cost >= 0),
  ADD CONSTRAINT stock_transactions_balance_non_negative CHECK (balance_after >= 0),
  ADD CONSTRAINT stock_transactions_project_shape CHECK (
    (type IN ('ISSUE', 'RETURN')) <= (project_id IS NOT NULL));

-- Stock never goes negative (an organization setting may allow it later).
ALTER TABLE stock_balances
  ADD CONSTRAINT stock_balances_quantity_non_negative CHECK (quantity >= 0),
  ADD CONSTRAINT stock_balances_value_non_negative CHECK (value >= 0),
  ADD CONSTRAINT stock_balances_empty_has_no_value CHECK (quantity > 0 OR value = 0);

-- 3. The ledger is append-only, and decided documents are history.
CREATE OR REPLACE FUNCTION buildora_stock_ledger_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'stock ledger entries cannot be changed or deleted (post a new document instead)'
    USING ERRCODE = 'check_violation';
END $$;

CREATE TRIGGER stock_transactions_guard
  BEFORE UPDATE OR DELETE ON stock_transactions
  FOR EACH ROW EXECUTE FUNCTION buildora_stock_ledger_guard();
CREATE TRIGGER stock_document_lines_guard
  BEFORE UPDATE OR DELETE ON stock_document_lines
  FOR EACH ROW EXECUTE FUNCTION buildora_stock_ledger_guard();

-- Only a waiting adjustment may change, and only to be decided or withdrawn; the
-- movement itself (warehouses, project, type, number, date, requester) never changes.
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
     OR NEW.requested_by_member_id IS DISTINCT FROM OLD.requested_by_member_id THEN
    RAISE EXCEPTION 'a stock document''s movement cannot be edited' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER stock_documents_guard
  BEFORE UPDATE ON stock_documents
  FOR EACH ROW EXECUTE FUNCTION buildora_stock_document_guard();

-- 4. Privileges for the application role. Items and warehouses are archived; documents,
--    lines and ledger rows are never deleted; balances only change through postings.
GRANT SELECT, INSERT, UPDATE ON inventory_items, warehouses, stock_documents, stock_balances
  TO buildora_app;
GRANT SELECT, INSERT ON stock_document_lines, stock_transactions TO buildora_app;
REVOKE DELETE, TRUNCATE ON inventory_items, warehouses, stock_documents, stock_document_lines,
  stock_transactions, stock_balances FROM buildora_app;
REVOKE UPDATE ON stock_document_lines, stock_transactions FROM buildora_app;
