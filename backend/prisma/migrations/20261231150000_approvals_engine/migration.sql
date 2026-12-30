-- Phase 7.3: approvals engine — approval rules (+ steps) and approval requests (+ steps).
-- Additive: four new tables and three enums. Existing tables are only READ (to open approval
-- requests for stock adjustments that are already waiting). Rollback: a forward migration
-- dropping the four tables; stock adjustments would then need their old approval code back.

-- CreateEnum
CREATE TYPE "ApprovalEntityType" AS ENUM ('STOCK_ADJUSTMENT', 'PURCHASE_REQUEST', 'PURCHASE_ORDER');

-- CreateEnum
CREATE TYPE "ApprovalRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ApprovalStepStatus" AS ENUM ('WAITING', 'PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateTable
CREATE TABLE "approval_rules" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "entity_type" "ApprovalEntityType" NOT NULL,
    "min_amount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "project_id" UUID,
    "archived_at" TIMESTAMPTZ(3),
    "created_by_member_id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "approval_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_rule_steps" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "rule_id" UUID NOT NULL,
    "step_no" INTEGER NOT NULL,
    "role_id" UUID NOT NULL,

    CONSTRAINT "approval_rule_steps_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_requests" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "entity_type" "ApprovalEntityType" NOT NULL,
    "entity_id" UUID NOT NULL,
    "entity_label" VARCHAR(150) NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "project_id" UUID,
    "rule_id" UUID,
    "rule_name" VARCHAR(100),
    "status" "ApprovalRequestStatus" NOT NULL,
    "current_step" INTEGER,
    "requested_by_member_id" UUID NOT NULL,
    "decided_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "approval_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_request_steps" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "step_no" INTEGER NOT NULL,
    "role_id" UUID,
    "permission_key" VARCHAR(100),
    "approver_label" VARCHAR(150) NOT NULL,
    "status" "ApprovalStepStatus" NOT NULL,
    "acted_by_member_id" UUID,
    "acted_at" TIMESTAMPTZ(3),
    "comment" VARCHAR(500),

    CONSTRAINT "approval_request_steps_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "approval_rules_organization_id_entity_type_idx" ON "approval_rules"("organization_id", "entity_type");

-- CreateIndex
CREATE UNIQUE INDEX "approval_rules_organization_id_id_key" ON "approval_rules"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "approval_rule_steps_organization_id_rule_id_step_no_key" ON "approval_rule_steps"("organization_id", "rule_id", "step_no");

-- CreateIndex
CREATE UNIQUE INDEX "approval_rule_steps_organization_id_id_key" ON "approval_rule_steps"("organization_id", "id");

-- CreateIndex
CREATE INDEX "approval_requests_organization_id_status_idx" ON "approval_requests"("organization_id", "status");

-- CreateIndex
CREATE INDEX "approval_requests_organization_id_entity_type_entity_id_idx" ON "approval_requests"("organization_id", "entity_type", "entity_id");

-- CreateIndex
CREATE UNIQUE INDEX "approval_requests_organization_id_id_key" ON "approval_requests"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "approval_request_steps_organization_id_request_id_step_no_key" ON "approval_request_steps"("organization_id", "request_id", "step_no");

-- CreateIndex
CREATE UNIQUE INDEX "approval_request_steps_organization_id_id_key" ON "approval_request_steps"("organization_id", "id");

-- AddForeignKey
ALTER TABLE "approval_rules" ADD CONSTRAINT "approval_rules_organization_id_project_id_fkey" FOREIGN KEY ("organization_id", "project_id") REFERENCES "projects"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "approval_rules" ADD CONSTRAINT "approval_rules_organization_id_created_by_member_id_fkey" FOREIGN KEY ("organization_id", "created_by_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "approval_rule_steps" ADD CONSTRAINT "approval_rule_steps_organization_id_rule_id_fkey" FOREIGN KEY ("organization_id", "rule_id") REFERENCES "approval_rules"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "approval_rule_steps" ADD CONSTRAINT "approval_rule_steps_organization_id_role_id_fkey" FOREIGN KEY ("organization_id", "role_id") REFERENCES "roles"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_organization_id_project_id_fkey" FOREIGN KEY ("organization_id", "project_id") REFERENCES "projects"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_organization_id_rule_id_fkey" FOREIGN KEY ("organization_id", "rule_id") REFERENCES "approval_rules"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_organization_id_requested_by_member_id_fkey" FOREIGN KEY ("organization_id", "requested_by_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "approval_request_steps" ADD CONSTRAINT "approval_request_steps_organization_id_request_id_fkey" FOREIGN KEY ("organization_id", "request_id") REFERENCES "approval_requests"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "approval_request_steps" ADD CONSTRAINT "approval_request_steps_organization_id_role_id_fkey" FOREIGN KEY ("organization_id", "role_id") REFERENCES "roles"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "approval_request_steps" ADD CONSTRAINT "approval_request_steps_organization_id_acted_by_member_id_fkey" FOREIGN KEY ("organization_id", "acted_by_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ═══════════════════════════════════════════════════════════════════════════════
-- SECURITY & INTEGRITY LAYER (hand-written)
-- ═══════════════════════════════════════════════════════════════════════════════

-- 1. Data rules.
ALTER TABLE approval_rules
  ADD CONSTRAINT approval_rules_name_not_blank CHECK (btrim(name) <> ''),
  ADD CONSTRAINT approval_rules_min_amount_non_negative CHECK (min_amount >= 0);
-- One active rule per (document type, project or all projects, amount): ties would be ambiguous.
CREATE UNIQUE INDEX approval_rules_active_tier_key ON approval_rules (
  organization_id, entity_type,
  COALESCE(project_id, '00000000-0000-0000-0000-000000000000'::uuid), min_amount)
  WHERE archived_at IS NULL;

ALTER TABLE approval_rule_steps
  ADD CONSTRAINT approval_rule_steps_step_no CHECK (step_no BETWEEN 1 AND 5);

ALTER TABLE approval_requests
  ADD CONSTRAINT approval_requests_amount_non_negative CHECK (amount >= 0),
  ADD CONSTRAINT approval_requests_current_step CHECK (
    (status = 'PENDING') = (current_step IS NOT NULL)),
  ADD CONSTRAINT approval_requests_decided CHECK (
    (status = 'PENDING') = (decided_at IS NULL));
-- A document has at most one open approval request.
CREATE UNIQUE INDEX approval_requests_one_pending ON approval_requests (organization_id, entity_type, entity_id)
  WHERE status = 'PENDING';

ALTER TABLE approval_request_steps
  ADD CONSTRAINT approval_request_steps_step_no CHECK (step_no BETWEEN 1 AND 5),
  ADD CONSTRAINT approval_request_steps_approver CHECK (
    (role_id IS NULL) <> (permission_key IS NULL)),
  ADD CONSTRAINT approval_request_steps_acted CHECK (
    (status IN ('APPROVED', 'REJECTED')) = (acted_by_member_id IS NOT NULL AND acted_at IS NOT NULL)),
  ADD CONSTRAINT approval_request_steps_reject_reason CHECK (
    status <> 'REJECTED' OR (comment IS NOT NULL AND btrim(comment) <> ''));

-- 2. Requests and steps are history: status only moves forward, a decided step never changes,
--    and nobody approves or rejects a step of their own request, or two steps of one request.
CREATE OR REPLACE FUNCTION buildora_approval_request_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'PENDING' THEN
    RAISE EXCEPTION 'approval request % is % and cannot change', OLD.id, OLD.status
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.entity_type IS DISTINCT FROM OLD.entity_type
     OR NEW.entity_id IS DISTINCT FROM OLD.entity_id
     OR NEW.amount IS DISTINCT FROM OLD.amount
     OR NEW.project_id IS DISTINCT FROM OLD.project_id
     OR NEW.rule_id IS DISTINCT FROM OLD.rule_id
     OR NEW.requested_by_member_id IS DISTINCT FROM OLD.requested_by_member_id THEN
    RAISE EXCEPTION 'what an approval request is about cannot change' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER approval_requests_guard
  BEFORE UPDATE ON approval_requests
  FOR EACH ROW EXECUTE FUNCTION buildora_approval_request_guard();

CREATE OR REPLACE FUNCTION buildora_approval_step_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  requester uuid;
BEGIN
  IF OLD.status NOT IN ('WAITING', 'PENDING') THEN
    RAISE EXCEPTION 'a decided approval step cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.request_id IS DISTINCT FROM OLD.request_id
     OR NEW.step_no IS DISTINCT FROM OLD.step_no
     OR NEW.role_id IS DISTINCT FROM OLD.role_id
     OR NEW.permission_key IS DISTINCT FROM OLD.permission_key THEN
    RAISE EXCEPTION 'who approves a step cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.acted_by_member_id IS NOT NULL AND NEW.status IN ('APPROVED', 'REJECTED') THEN
    SELECT requested_by_member_id INTO requester
      FROM approval_requests
     WHERE organization_id = NEW.organization_id AND id = NEW.request_id;
    IF requester = NEW.acted_by_member_id THEN
      RAISE EXCEPTION 'nobody approves their own request' USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM approval_request_steps s
                WHERE s.organization_id = NEW.organization_id
                  AND s.request_id = NEW.request_id
                  AND s.id <> NEW.id
                  AND s.acted_by_member_id = NEW.acted_by_member_id) THEN
      RAISE EXCEPTION 'one person approves at most one step of a request' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER approval_request_steps_guard
  BEFORE UPDATE ON approval_request_steps
  FOR EACH ROW EXECUTE FUNCTION buildora_approval_step_guard();

-- 3. Stock adjustments already waiting get an approval request with the default step
--    (anyone with inventory.adjust.approve), so they can still be decided. Their value is
--    estimated from the rates entered (stock going out is valued when approved). The stock
--    tables are behind FORCEd RLS and this must reach every organization, so FORCE is lifted
--    for this ONE atomic block and restored before it ends (the new tables get RLS below).
DO $$
BEGIN
  ALTER TABLE stock_documents NO FORCE ROW LEVEL SECURITY;
  ALTER TABLE stock_document_lines NO FORCE ROW LEVEL SECURITY;
  ALTER TABLE warehouses NO FORCE ROW LEVEL SECURITY;

  CREATE TEMP TABLE pending_adjustments ON COMMIT DROP AS
  SELECT gen_random_uuid() AS request_id, d.organization_id, d.id AS document_id,
         d.document_number, d.requested_by_member_id, d.created_at, w.project_id,
         COALESCE((SELECT round(sum(l.quantity * l.unit_cost), 2)
                     FROM stock_document_lines l
                    WHERE l.organization_id = d.organization_id AND l.document_id = d.id
                      AND l.direction = 'IN' AND l.unit_cost IS NOT NULL), 0) AS amount
    FROM stock_documents d
    JOIN warehouses w ON w.organization_id = d.organization_id AND w.id = d.warehouse_id
   WHERE d.type = 'ADJUSTMENT' AND d.status = 'PENDING_APPROVAL';

  INSERT INTO approval_requests (id, organization_id, entity_type, entity_id, entity_label, amount,
                                 project_id, status, current_step, requested_by_member_id,
                                 created_at, updated_at)
  SELECT request_id, organization_id, 'STOCK_ADJUSTMENT', document_id, document_number, amount,
         project_id, 'PENDING', 1, requested_by_member_id, created_at, now()
    FROM pending_adjustments;

  INSERT INTO approval_request_steps (id, organization_id, request_id, step_no, permission_key,
                                      approver_label, status)
  SELECT gen_random_uuid(), organization_id, request_id, 1, 'inventory.adjust.approve',
         'Anyone who may approve stock adjustments', 'PENDING'
    FROM pending_adjustments;

  ALTER TABLE stock_documents FORCE ROW LEVEL SECURITY;
  ALTER TABLE stock_document_lines FORCE ROW LEVEL SECURITY;
  ALTER TABLE warehouses FORCE ROW LEVEL SECURITY;
END $$;

-- 4. Tenant isolation on every new table.
SELECT buildora_apply_tenant_rls('approval_rules');
SELECT buildora_apply_tenant_rls('approval_rule_steps');
SELECT buildora_apply_tenant_rls('approval_requests');
SELECT buildora_apply_tenant_rls('approval_request_steps');

-- 5. Privileges for the application role. Rules are archived (their steps are replaced as a
--    whole when a rule is edited); requests and steps are never deleted.
GRANT SELECT, INSERT, UPDATE ON approval_rules, approval_requests, approval_request_steps TO buildora_app;
GRANT SELECT, INSERT, DELETE ON approval_rule_steps TO buildora_app;
REVOKE DELETE, TRUNCATE ON approval_rules, approval_requests, approval_request_steps FROM buildora_app;
REVOKE UPDATE, TRUNCATE ON approval_rule_steps FROM buildora_app;
