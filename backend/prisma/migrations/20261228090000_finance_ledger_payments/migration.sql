-- CreateEnum
CREATE TYPE "FiscalYearStatus" AS ENUM ('OPEN', 'CLOSED');

-- CreateEnum
CREATE TYPE "AccountType" AS ENUM ('ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE');

-- CreateEnum
CREATE TYPE "JournalStatus" AS ENUM ('DRAFT', 'POSTED', 'REVERSED');

-- CreateEnum
CREATE TYPE "InvoiceStatus" AS ENUM ('DRAFT', 'ISSUED', 'PARTIALLY_PAID', 'PAID', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PaymentMode" AS ENUM ('CASH', 'CHEQUE', 'NEFT', 'RTGS', 'IMPS', 'UPI', 'CARD', 'OTHER');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('RECORDED', 'CLEARED', 'BOUNCED', 'REVERSED');

-- CreateTable
CREATE TABLE "fiscal_years" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "label" VARCHAR(20) NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "status" "FiscalYearStatus" NOT NULL DEFAULT 'OPEN',
    "closed_at" TIMESTAMPTZ(3),
    "closed_by_member_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "fiscal_years_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "accounts" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "type" "AccountType" NOT NULL,
    "parent_id" UUID,
    "system_key" VARCHAR(40),
    "is_deposit_account" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "journal_entries" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "entry_number" VARCHAR(30),
    "entry_date" DATE NOT NULL,
    "status" "JournalStatus" NOT NULL DEFAULT 'DRAFT',
    "narration" VARCHAR(500) NOT NULL,
    "source_type" VARCHAR(30) NOT NULL,
    "source_id" UUID,
    "fiscal_year_id" UUID,
    "reversal_of_id" UUID,
    "created_by_member_id" UUID NOT NULL,
    "posted_by_member_id" UUID,
    "posted_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "journal_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "journal_entry_lines" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "entry_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "debit" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "credit" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "description" VARCHAR(300),
    "project_id" UUID,
    "customer_id" UUID,
    "booking_id" UUID,
    "sort_order" SMALLINT NOT NULL,

    CONSTRAINT "journal_entry_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoices" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "invoice_number" VARCHAR(30),
    "booking_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "status" "InvoiceStatus" NOT NULL DEFAULT 'DRAFT',
    "issue_date" DATE,
    "due_date" DATE NOT NULL,
    "subtotal" DECIMAL(18,2) NOT NULL,
    "gst_amount" DECIMAL(18,2) NOT NULL,
    "total" DECIMAL(18,2) NOT NULL,
    "paid_amount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "notes" VARCHAR(1000),
    "cancel_reason" VARCHAR(500),
    "cancelled_at" TIMESTAMPTZ(3),
    "created_by_member_id" UUID NOT NULL,
    "issued_by_member_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_items" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "schedule_item_id" UUID,
    "description" VARCHAR(200) NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "gst_amount" DECIMAL(18,2) NOT NULL,
    "paid_amount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "sort_order" SMALLINT NOT NULL,

    CONSTRAINT "invoice_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "payment_number" VARCHAR(30) NOT NULL,
    "idempotency_key" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "deposit_account_id" UUID NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "mode" "PaymentMode" NOT NULL,
    "reference_number" VARCHAR(60),
    "bank_name" VARCHAR(100),
    "payment_date" DATE NOT NULL,
    "status" "PaymentStatus" NOT NULL DEFAULT 'RECORDED',
    "cleared_date" DATE,
    "bounced_date" DATE,
    "status_reason" VARCHAR(500),
    "notes" VARCHAR(1000),
    "recorded_by_member_id" UUID NOT NULL,
    "reversed_by_member_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_allocations" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "reversed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "receipts" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "receipt_number" VARCHAR(30) NOT NULL,
    "payment_id" UUID NOT NULL,
    "issued_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "issued_by_member_id" UUID NOT NULL,

    CONSTRAINT "receipts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "fiscal_years_organization_id_start_date_key" ON "fiscal_years"("organization_id", "start_date");

-- CreateIndex
CREATE UNIQUE INDEX "fiscal_years_organization_id_id_key" ON "fiscal_years"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "accounts_organization_id_code_key" ON "accounts"("organization_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "accounts_organization_id_system_key_key" ON "accounts"("organization_id", "system_key");

-- CreateIndex
CREATE UNIQUE INDEX "accounts_organization_id_id_key" ON "accounts"("organization_id", "id");

-- CreateIndex
CREATE INDEX "journal_entries_organization_id_entry_date_idx" ON "journal_entries"("organization_id", "entry_date");

-- CreateIndex
CREATE INDEX "journal_entries_organization_id_source_type_source_id_idx" ON "journal_entries"("organization_id", "source_type", "source_id");

-- CreateIndex
CREATE UNIQUE INDEX "journal_entries_organization_id_entry_number_key" ON "journal_entries"("organization_id", "entry_number");

-- CreateIndex
CREATE UNIQUE INDEX "journal_entries_organization_id_reversal_of_id_key" ON "journal_entries"("organization_id", "reversal_of_id");

-- CreateIndex
CREATE UNIQUE INDEX "journal_entries_organization_id_id_key" ON "journal_entries"("organization_id", "id");

-- CreateIndex
CREATE INDEX "journal_entry_lines_organization_id_entry_id_idx" ON "journal_entry_lines"("organization_id", "entry_id");

-- CreateIndex
CREATE INDEX "journal_entry_lines_organization_id_account_id_idx" ON "journal_entry_lines"("organization_id", "account_id");

-- CreateIndex
CREATE INDEX "journal_entry_lines_organization_id_customer_id_idx" ON "journal_entry_lines"("organization_id", "customer_id");

-- CreateIndex
CREATE INDEX "journal_entry_lines_organization_id_booking_id_idx" ON "journal_entry_lines"("organization_id", "booking_id");

-- CreateIndex
CREATE UNIQUE INDEX "journal_entry_lines_organization_id_id_key" ON "journal_entry_lines"("organization_id", "id");

-- CreateIndex
CREATE INDEX "invoices_organization_id_booking_id_idx" ON "invoices"("organization_id", "booking_id");

-- CreateIndex
CREATE INDEX "invoices_organization_id_customer_id_idx" ON "invoices"("organization_id", "customer_id");

-- CreateIndex
CREATE INDEX "invoices_organization_id_status_due_date_idx" ON "invoices"("organization_id", "status", "due_date");

-- CreateIndex
CREATE INDEX "invoices_organization_id_project_id_status_idx" ON "invoices"("organization_id", "project_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_organization_id_invoice_number_key" ON "invoices"("organization_id", "invoice_number");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_organization_id_id_key" ON "invoices"("organization_id", "id");

-- CreateIndex
CREATE INDEX "invoice_items_organization_id_invoice_id_idx" ON "invoice_items"("organization_id", "invoice_id");

-- CreateIndex
CREATE INDEX "invoice_items_organization_id_schedule_item_id_idx" ON "invoice_items"("organization_id", "schedule_item_id");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_items_organization_id_id_key" ON "invoice_items"("organization_id", "id");

-- CreateIndex
CREATE INDEX "payments_organization_id_booking_id_idx" ON "payments"("organization_id", "booking_id");

-- CreateIndex
CREATE INDEX "payments_organization_id_customer_id_idx" ON "payments"("organization_id", "customer_id");

-- CreateIndex
CREATE INDEX "payments_organization_id_status_payment_date_idx" ON "payments"("organization_id", "status", "payment_date");

-- CreateIndex
CREATE UNIQUE INDEX "payments_organization_id_idempotency_key_key" ON "payments"("organization_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "payments_organization_id_payment_number_key" ON "payments"("organization_id", "payment_number");

-- CreateIndex
CREATE UNIQUE INDEX "payments_organization_id_id_key" ON "payments"("organization_id", "id");

-- CreateIndex
CREATE INDEX "payment_allocations_organization_id_payment_id_idx" ON "payment_allocations"("organization_id", "payment_id");

-- CreateIndex
CREATE INDEX "payment_allocations_organization_id_invoice_id_idx" ON "payment_allocations"("organization_id", "invoice_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_allocations_organization_id_id_key" ON "payment_allocations"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "receipts_organization_id_receipt_number_key" ON "receipts"("organization_id", "receipt_number");

-- CreateIndex
CREATE UNIQUE INDEX "receipts_organization_id_payment_id_key" ON "receipts"("organization_id", "payment_id");

-- CreateIndex
CREATE UNIQUE INDEX "receipts_organization_id_id_key" ON "receipts"("organization_id", "id");

-- AddForeignKey
ALTER TABLE "fiscal_years" ADD CONSTRAINT "fiscal_years_organization_id_closed_by_member_id_fkey" FOREIGN KEY ("organization_id", "closed_by_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_organization_id_parent_id_fkey" FOREIGN KEY ("organization_id", "parent_id") REFERENCES "accounts"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_organization_id_fiscal_year_id_fkey" FOREIGN KEY ("organization_id", "fiscal_year_id") REFERENCES "fiscal_years"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_organization_id_reversal_of_id_fkey" FOREIGN KEY ("organization_id", "reversal_of_id") REFERENCES "journal_entries"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_organization_id_created_by_member_id_fkey" FOREIGN KEY ("organization_id", "created_by_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_organization_id_posted_by_member_id_fkey" FOREIGN KEY ("organization_id", "posted_by_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "journal_entry_lines" ADD CONSTRAINT "journal_entry_lines_organization_id_entry_id_fkey" FOREIGN KEY ("organization_id", "entry_id") REFERENCES "journal_entries"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "journal_entry_lines" ADD CONSTRAINT "journal_entry_lines_organization_id_account_id_fkey" FOREIGN KEY ("organization_id", "account_id") REFERENCES "accounts"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "journal_entry_lines" ADD CONSTRAINT "journal_entry_lines_organization_id_project_id_fkey" FOREIGN KEY ("organization_id", "project_id") REFERENCES "projects"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "journal_entry_lines" ADD CONSTRAINT "journal_entry_lines_organization_id_customer_id_fkey" FOREIGN KEY ("organization_id", "customer_id") REFERENCES "customers"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "journal_entry_lines" ADD CONSTRAINT "journal_entry_lines_organization_id_booking_id_fkey" FOREIGN KEY ("organization_id", "booking_id") REFERENCES "bookings"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_organization_id_booking_id_fkey" FOREIGN KEY ("organization_id", "booking_id") REFERENCES "bookings"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_organization_id_customer_id_fkey" FOREIGN KEY ("organization_id", "customer_id") REFERENCES "customers"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_organization_id_project_id_fkey" FOREIGN KEY ("organization_id", "project_id") REFERENCES "projects"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_organization_id_created_by_member_id_fkey" FOREIGN KEY ("organization_id", "created_by_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_organization_id_issued_by_member_id_fkey" FOREIGN KEY ("organization_id", "issued_by_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_organization_id_invoice_id_fkey" FOREIGN KEY ("organization_id", "invoice_id") REFERENCES "invoices"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_organization_id_schedule_item_id_fkey" FOREIGN KEY ("organization_id", "schedule_item_id") REFERENCES "booking_schedule_items"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_organization_id_booking_id_fkey" FOREIGN KEY ("organization_id", "booking_id") REFERENCES "bookings"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_organization_id_customer_id_fkey" FOREIGN KEY ("organization_id", "customer_id") REFERENCES "customers"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_organization_id_project_id_fkey" FOREIGN KEY ("organization_id", "project_id") REFERENCES "projects"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_organization_id_deposit_account_id_fkey" FOREIGN KEY ("organization_id", "deposit_account_id") REFERENCES "accounts"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_organization_id_recorded_by_member_id_fkey" FOREIGN KEY ("organization_id", "recorded_by_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_organization_id_reversed_by_member_id_fkey" FOREIGN KEY ("organization_id", "reversed_by_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_organization_id_payment_id_fkey" FOREIGN KEY ("organization_id", "payment_id") REFERENCES "payments"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_organization_id_invoice_id_fkey" FOREIGN KEY ("organization_id", "invoice_id") REFERENCES "invoices"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_organization_id_payment_id_fkey" FOREIGN KEY ("organization_id", "payment_id") REFERENCES "payments"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_organization_id_issued_by_member_id_fkey" FOREIGN KEY ("organization_id", "issued_by_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- ═══════════════════════════════════════════════════════════════════════════════
-- SECURITY & INTEGRITY LAYER (hand-written)
-- ═══════════════════════════════════════════════════════════════════════════════

-- 1. Tenant isolation on every new table.
SELECT buildora_apply_tenant_rls('fiscal_years');
SELECT buildora_apply_tenant_rls('accounts');
SELECT buildora_apply_tenant_rls('journal_entries');
SELECT buildora_apply_tenant_rls('journal_entry_lines');
SELECT buildora_apply_tenant_rls('invoices');
SELECT buildora_apply_tenant_rls('invoice_items');
SELECT buildora_apply_tenant_rls('payments');
SELECT buildora_apply_tenant_rls('payment_allocations');
SELECT buildora_apply_tenant_rls('receipts');

-- 2. Data rules.
ALTER TABLE fiscal_years
  ADD CONSTRAINT fiscal_years_range_valid CHECK (start_date < end_date),
  ADD CONSTRAINT fiscal_years_closed_consistent CHECK ((status = 'CLOSED') = (closed_at IS NOT NULL));
ALTER TABLE accounts
  ADD CONSTRAINT accounts_code_not_blank CHECK (btrim(code) <> ''),
  ADD CONSTRAINT accounts_name_not_blank CHECK (btrim(name) <> ''),
  ADD CONSTRAINT accounts_not_own_parent CHECK (parent_id IS NULL OR parent_id <> id),
  ADD CONSTRAINT accounts_system_stay_active CHECK (system_key IS NULL OR is_active);
ALTER TABLE journal_entries
  ADD CONSTRAINT journal_entries_narration_not_blank CHECK (btrim(narration) <> ''),
  ADD CONSTRAINT journal_entries_posted_consistent CHECK (
    status = 'DRAFT' OR (entry_number IS NOT NULL AND posted_at IS NOT NULL AND fiscal_year_id IS NOT NULL)),
  ADD CONSTRAINT journal_entries_not_own_reversal CHECK (reversal_of_id IS NULL OR reversal_of_id <> id);
ALTER TABLE journal_entry_lines
  ADD CONSTRAINT journal_entry_lines_one_side CHECK (
    debit >= 0 AND credit >= 0 AND ((debit = 0) <> (credit = 0)));
ALTER TABLE invoices
  ADD CONSTRAINT invoices_amounts_valid CHECK (
    subtotal >= 0 AND gst_amount >= 0 AND total = subtotal + gst_amount AND total > 0 AND
    paid_amount >= 0 AND paid_amount <= total),
  ADD CONSTRAINT invoices_issued_consistent CHECK (
    status = 'DRAFT' OR (status = 'CANCELLED' AND invoice_number IS NULL) OR
    (invoice_number IS NOT NULL AND issue_date IS NOT NULL)),
  ADD CONSTRAINT invoices_cancelled_consistent CHECK ((status = 'CANCELLED') = (cancelled_at IS NOT NULL)),
  ADD CONSTRAINT invoices_paid_status_consistent CHECK (
    (status <> 'PAID' OR paid_amount = total) AND
    (status NOT IN ('DRAFT', 'ISSUED', 'PARTIALLY_PAID') OR paid_amount < total) AND
    (status NOT IN ('DRAFT', 'ISSUED') OR paid_amount = 0) AND
    (status <> 'PARTIALLY_PAID' OR paid_amount > 0));
ALTER TABLE invoice_items
  ADD CONSTRAINT invoice_items_amounts_valid CHECK (
    amount >= 0 AND gst_amount >= 0 AND paid_amount >= 0 AND paid_amount <= amount + gst_amount AND
    amount + gst_amount > 0),
  ADD CONSTRAINT invoice_items_description_not_blank CHECK (btrim(description) <> '');
ALTER TABLE payments
  ADD CONSTRAINT payments_amount_positive CHECK (amount > 0),
  ADD CONSTRAINT payments_cleared_consistent CHECK (status <> 'CLEARED' OR cleared_date IS NOT NULL),
  ADD CONSTRAINT payments_bounced_consistent CHECK (status <> 'BOUNCED' OR bounced_date IS NOT NULL);
ALTER TABLE payment_allocations
  ADD CONSTRAINT payment_allocations_amount_positive CHECK (amount > 0);

-- 3. Posted ledger entries are immutable. The only change allowed to a POSTED header is
--    POSTED → REVERSED (nothing else may change); lines can only change while DRAFT.
CREATE OR REPLACE FUNCTION buildora_journal_entry_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'DRAFT' THEN
      RAISE EXCEPTION 'posted journal entries cannot be deleted' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status = 'REVERSED' THEN
    RAISE EXCEPTION 'reversed journal entries cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'POSTED' THEN
    IF NEW.status <> 'REVERSED'
       OR NEW.entry_number IS DISTINCT FROM OLD.entry_number
       OR NEW.entry_date IS DISTINCT FROM OLD.entry_date
       OR NEW.narration IS DISTINCT FROM OLD.narration
       OR NEW.source_type IS DISTINCT FROM OLD.source_type
       OR NEW.source_id IS DISTINCT FROM OLD.source_id
       OR NEW.fiscal_year_id IS DISTINCT FROM OLD.fiscal_year_id
       OR NEW.reversal_of_id IS DISTINCT FROM OLD.reversal_of_id
       OR NEW.posted_at IS DISTINCT FROM OLD.posted_at
       OR NEW.posted_by_member_id IS DISTINCT FROM OLD.posted_by_member_id
       OR NEW.organization_id IS DISTINCT FROM OLD.organization_id THEN
      RAISE EXCEPTION 'posted journal entries are immutable (reverse them instead)'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER journal_entries_guard
  BEFORE UPDATE OR DELETE ON journal_entries
  FOR EACH ROW EXECUTE FUNCTION buildora_journal_entry_guard();

CREATE OR REPLACE FUNCTION buildora_journal_line_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  entry_status "JournalStatus";
BEGIN
  SELECT status INTO entry_status FROM journal_entries
   WHERE id = COALESCE(NEW.entry_id, OLD.entry_id)
     AND organization_id = COALESCE(NEW.organization_id, OLD.organization_id);
  IF entry_status IS DISTINCT FROM 'DRAFT' THEN
    RAISE EXCEPTION 'lines of a posted journal entry cannot change' USING ERRCODE = 'check_violation';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;

CREATE TRIGGER journal_entry_lines_guard
  BEFORE INSERT OR UPDATE OR DELETE ON journal_entry_lines
  FOR EACH ROW EXECUTE FUNCTION buildora_journal_line_guard();

-- 4. Balanced entries: re-checked at COMMIT (defence in depth; the service checks first).
CREATE OR REPLACE FUNCTION buildora_journal_balance_check() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  total_debit NUMERIC;
  total_credit NUMERIC;
  line_count INT;
BEGIN
  IF NEW.status = 'DRAFT' THEN
    RETURN NULL;
  END IF;
  SELECT COALESCE(SUM(debit), 0), COALESCE(SUM(credit), 0), COUNT(*)
    INTO total_debit, total_credit, line_count
    FROM journal_entry_lines
   WHERE entry_id = NEW.id AND organization_id = NEW.organization_id;
  IF line_count < 2 OR total_debit <> total_credit OR total_debit <= 0 THEN
    RAISE EXCEPTION 'journal entry % is not balanced (debit %, credit %, % lines)',
      NEW.id, total_debit, total_credit, line_count USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER journal_entries_balanced
  AFTER INSERT OR UPDATE ON journal_entries
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION buildora_journal_balance_check();

-- 5. Privileges for the application role. Nothing financial is ever deleted (draft
--    journal lines excepted: a draft can be edited); receipts are written once.
GRANT SELECT, INSERT, UPDATE ON fiscal_years, accounts, journal_entries, invoices, invoice_items,
  payments, payment_allocations TO buildora_app;
GRANT SELECT, INSERT, DELETE ON journal_entry_lines TO buildora_app;
GRANT SELECT, INSERT ON receipts TO buildora_app;
REVOKE DELETE ON fiscal_years, accounts, journal_entries, invoices, invoice_items, payments,
  payment_allocations, receipts FROM buildora_app;
REVOKE UPDATE ON journal_entry_lines, receipts FROM buildora_app;
REVOKE TRUNCATE ON fiscal_years, accounts, journal_entries, journal_entry_lines, invoices,
  invoice_items, payments, payment_allocations, receipts FROM buildora_app;
