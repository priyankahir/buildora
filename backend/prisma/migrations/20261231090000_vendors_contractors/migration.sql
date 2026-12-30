-- Phase 7.1: vendors & contractors, and their bank accounts (four-eyes approval).
-- Additive only: two new tables, one enum, the new permission for existing Owner roles.
-- Rollback: a forward migration dropping vendor_bank_accounts, vendors and the enum
-- (no other table refers to them yet).

-- CreateEnum
CREATE TYPE "BankAccountStatus" AS ENUM ('PENDING', 'ACTIVE', 'REJECTED', 'CANCELLED', 'REPLACED');

-- CreateTable
CREATE TABLE "vendors" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "vendor_code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(150) NOT NULL,
    "legal_name" VARCHAR(200),
    "is_supplier" BOOLEAN NOT NULL DEFAULT false,
    "is_contractor" BOOLEAN NOT NULL DEFAULT false,
    "category" VARCHAR(100),
    "gstin" CHAR(15),
    "pan" CHAR(10),
    "contact_name" VARCHAR(100),
    "phone" VARCHAR(20),
    "email" VARCHAR(254),
    "address_line" VARCHAR(300),
    "city" VARCHAR(100),
    "state" VARCHAR(100),
    "pincode" VARCHAR(10),
    "payment_terms_days" INTEGER,
    "notes" VARCHAR(2000),
    "archived_at" TIMESTAMPTZ(3),
    "created_by_member_id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "vendors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_bank_accounts" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "vendor_id" UUID NOT NULL,
    "account_holder_name" VARCHAR(150) NOT NULL,
    "bank_name" VARCHAR(100) NOT NULL,
    "branch" VARCHAR(100),
    "ifsc" CHAR(11) NOT NULL,
    "account_last4" CHAR(4) NOT NULL,
    "account_encrypted" VARCHAR(200) NOT NULL,
    "status" "BankAccountStatus" NOT NULL DEFAULT 'PENDING',
    "requested_by_member_id" UUID NOT NULL,
    "requested_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_by_member_id" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "rejection_reason" VARCHAR(300),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "vendor_bank_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "vendors_organization_id_archived_at_idx" ON "vendors"("organization_id", "archived_at");

-- CreateIndex
CREATE UNIQUE INDEX "vendors_organization_id_vendor_code_key" ON "vendors"("organization_id", "vendor_code");

-- CreateIndex
CREATE UNIQUE INDEX "vendors_organization_id_id_key" ON "vendors"("organization_id", "id");

-- CreateIndex
CREATE INDEX "vendor_bank_accounts_organization_id_vendor_id_idx" ON "vendor_bank_accounts"("organization_id", "vendor_id");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_bank_accounts_organization_id_id_key" ON "vendor_bank_accounts"("organization_id", "id");

-- AddForeignKey
ALTER TABLE "vendors" ADD CONSTRAINT "vendors_organization_id_created_by_member_id_fkey" FOREIGN KEY ("organization_id", "created_by_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "vendor_bank_accounts" ADD CONSTRAINT "vendor_bank_accounts_organization_id_vendor_id_fkey" FOREIGN KEY ("organization_id", "vendor_id") REFERENCES "vendors"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "vendor_bank_accounts" ADD CONSTRAINT "vendor_bank_accounts_organization_id_requested_by_member_i_fkey" FOREIGN KEY ("organization_id", "requested_by_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "vendor_bank_accounts" ADD CONSTRAINT "vendor_bank_accounts_organization_id_decided_by_member_id_fkey" FOREIGN KEY ("organization_id", "decided_by_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ═══════════════════════════════════════════════════════════════════════════════
-- SECURITY & INTEGRITY LAYER (hand-written)
-- ═══════════════════════════════════════════════════════════════════════════════

-- 1. Tenant isolation on every new table.
SELECT buildora_apply_tenant_rls('vendors');
SELECT buildora_apply_tenant_rls('vendor_bank_accounts');

-- 2. Data rules the database enforces whatever the application does.
ALTER TABLE vendors
  ADD CONSTRAINT vendors_name_not_blank CHECK (btrim(name) <> ''),
  ADD CONSTRAINT vendors_has_kind CHECK (is_supplier OR is_contractor),
  ADD CONSTRAINT vendors_payment_terms_range CHECK (
    payment_terms_days IS NULL OR payment_terms_days BETWEEN 0 AND 365),
  ADD CONSTRAINT vendors_gstin_format CHECK (
    gstin IS NULL OR gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  ADD CONSTRAINT vendors_pan_format CHECK (pan IS NULL OR pan ~ '^[A-Z]{5}[0-9]{4}[A-Z]$');

-- One active vendor per GSTIN: a second record for the same business is how duplicate
-- payments happen. Archived vendors do not count.
CREATE UNIQUE INDEX vendors_active_gstin_key ON vendors (organization_id, gstin)
  WHERE gstin IS NOT NULL AND archived_at IS NULL;

ALTER TABLE vendor_bank_accounts
  ADD CONSTRAINT vendor_bank_accounts_last4_digits CHECK (account_last4 ~ '^[0-9]{4}$'),
  ADD CONSTRAINT vendor_bank_accounts_ifsc_format CHECK (ifsc ~ '^[A-Z]{4}0[A-Z0-9]{6}$'),
  ADD CONSTRAINT vendor_bank_accounts_holder_not_blank CHECK (btrim(account_holder_name) <> ''),
  ADD CONSTRAINT vendor_bank_accounts_decided_consistent CHECK (
    (status = 'PENDING') = (decided_by_member_id IS NULL AND decided_at IS NULL)),
  ADD CONSTRAINT vendor_bank_accounts_rejected_needs_reason CHECK (
    status <> 'REJECTED' OR (rejection_reason IS NOT NULL AND btrim(rejection_reason) <> '')),
  -- Four-eyes: an account is approved (or rejected) by someone other than the requester.
  -- Withdrawing (CANCELLED) may be done by the requester.
  ADD CONSTRAINT vendor_bank_accounts_four_eyes CHECK (
    status NOT IN ('ACTIVE', 'REPLACED', 'REJECTED')
    OR decided_by_member_id <> requested_by_member_id);

-- At most one approved account and one waiting change per vendor.
CREATE UNIQUE INDEX vendor_bank_accounts_one_active ON vendor_bank_accounts (organization_id, vendor_id)
  WHERE status = 'ACTIVE';
CREATE UNIQUE INDEX vendor_bank_accounts_one_pending ON vendor_bank_accounts (organization_id, vendor_id)
  WHERE status = 'PENDING';

-- 3. Bank account rows are history: the account itself never changes after it is entered
--    (a correction is a new row), and the status only moves forward:
--    PENDING → ACTIVE | REJECTED | CANCELLED, ACTIVE → REPLACED.
CREATE OR REPLACE FUNCTION buildora_vendor_bank_account_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.vendor_id IS DISTINCT FROM OLD.vendor_id
     OR NEW.account_holder_name IS DISTINCT FROM OLD.account_holder_name
     OR NEW.bank_name IS DISTINCT FROM OLD.bank_name
     OR NEW.branch IS DISTINCT FROM OLD.branch
     OR NEW.ifsc IS DISTINCT FROM OLD.ifsc
     OR NEW.account_last4 IS DISTINCT FROM OLD.account_last4
     OR NEW.account_encrypted IS DISTINCT FROM OLD.account_encrypted
     OR NEW.requested_by_member_id IS DISTINCT FROM OLD.requested_by_member_id
     OR NEW.requested_at IS DISTINCT FROM OLD.requested_at THEN
    RAISE EXCEPTION 'vendor bank accounts cannot be edited (enter a new account instead)'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'PENDING' AND NEW.status IN ('ACTIVE', 'REJECTED', 'CANCELLED'))
       OR (OLD.status = 'ACTIVE' AND NEW.status = 'REPLACED')) THEN
    RAISE EXCEPTION 'vendor bank account status cannot change from % to %', OLD.status, NEW.status
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status <> 'PENDING' AND (
       NEW.decided_by_member_id IS DISTINCT FROM OLD.decided_by_member_id
       OR NEW.decided_at IS DISTINCT FROM OLD.decided_at
       OR NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason) THEN
    RAISE EXCEPTION 'a decided bank account change cannot be changed'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER vendor_bank_accounts_guard
  BEFORE UPDATE ON vendor_bank_accounts
  FOR EACH ROW EXECUTE FUNCTION buildora_vendor_bank_account_guard();

-- 4. Privileges for the application role. Vendors are archived and bank accounts kept as
--    history: neither is ever deleted.
GRANT SELECT, INSERT, UPDATE ON vendors, vendor_bank_accounts TO buildora_app;
REVOKE DELETE, TRUNCATE ON vendors, vendor_bank_accounts FROM buildora_app;

-- 5. Existing organizations: give their Owner role the new 'vendor.bank.approve'
--    permission (the Owner role holds every permission and cannot be edited). Other roles
--    of existing organizations are left as their owners configured them; new
--    organizations get the role templates (Admin, Finance Manager). The catalogue row is
--    inserted here so the foreign key holds before the reference seed runs. Role rows are
--    behind FORCEd RLS and this must reach every organization, so FORCE is lifted for this
--    ONE atomic block and restored before it ends (same pattern as
--    20261230180100_owner_impersonate_permission).
INSERT INTO permissions (key, module, description, is_sensitive)
VALUES ('vendor.bank.approve', 'vendors',
        'Approve vendor bank account changes and view full account numbers', true)
ON CONFLICT (key) DO NOTHING;

DO $$
BEGIN
  ALTER TABLE roles NO FORCE ROW LEVEL SECURITY;
  ALTER TABLE role_permissions NO FORCE ROW LEVEL SECURITY;
  ALTER TABLE member_roles NO FORCE ROW LEVEL SECURITY;
  ALTER TABLE organization_members NO FORCE ROW LEVEL SECURITY;

  INSERT INTO role_permissions (organization_id, role_id, permission_key)
  SELECT organization_id, id, 'vendor.bank.approve'
  FROM roles
  WHERE system_key = 'ORG_OWNER'
  ON CONFLICT DO NOTHING;

  ALTER TABLE roles FORCE ROW LEVEL SECURITY;
  ALTER TABLE role_permissions FORCE ROW LEVEL SECURITY;
  ALTER TABLE member_roles FORCE ROW LEVEL SECURITY;
  ALTER TABLE organization_members FORCE ROW LEVEL SECURITY;
END $$;
