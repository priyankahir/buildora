-- CreateEnum
CREATE TYPE "LeadStatus" AS ENUM ('NEW', 'CONTACTED', 'QUALIFIED', 'SITE_VISIT_SCHEDULED', 'SITE_VISIT_DONE', 'NEGOTIATION', 'WON', 'LOST');

-- CreateEnum
CREATE TYPE "LeadActivityType" AS ENUM ('NOTE', 'CALL', 'EMAIL', 'WHATSAPP', 'MEETING', 'STATUS_CHANGE', 'ASSIGNMENT', 'FOLLOW_UP', 'SITE_VISIT', 'CONVERSION');

-- CreateEnum
CREATE TYPE "FollowUpStatus" AS ENUM ('PENDING', 'DONE', 'CANCELLED');

-- CreateEnum
CREATE TYPE "SiteVisitStatus" AS ENUM ('SCHEDULED', 'COMPLETED', 'CANCELLED', 'NO_SHOW');

-- CreateEnum
CREATE TYPE "KycStatus" AS ENUM ('PENDING', 'VERIFIED', 'REJECTED');

-- CreateTable
CREATE TABLE "document_sequences" (
    "organization_id" UUID NOT NULL,
    "key" VARCHAR(40) NOT NULL,
    "next_value" INTEGER NOT NULL DEFAULT 1,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "document_sequences_pkey" PRIMARY KEY ("organization_id","key")
);

-- CreateTable
CREATE TABLE "lead_sources" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "lead_sources_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leads" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "full_name" VARCHAR(150) NOT NULL,
    "phone" VARCHAR(20) NOT NULL,
    "phone_normalized" VARCHAR(16) NOT NULL,
    "email" VARCHAR(254),
    "email_normalized" VARCHAR(254),
    "city" VARCHAR(100),
    "source_id" UUID,
    "project_id" UUID,
    "preferred_unit_type" "UnitType",
    "preferred_configuration" VARCHAR(30),
    "budget_min" DECIMAL(18,2),
    "budget_max" DECIMAL(18,2),
    "notes" VARCHAR(2000),
    "status" "LeadStatus" NOT NULL DEFAULT 'NEW',
    "lost_reason" VARCHAR(300),
    "assigned_member_id" UUID,
    "created_by_member_id" UUID NOT NULL,
    "customer_id" UUID,
    "converted_at" TIMESTAMPTZ(3),
    "next_follow_up_at" TIMESTAMPTZ(3),
    "last_activity_at" TIMESTAMPTZ(3),
    "status_changed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "leads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lead_activities" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "type" "LeadActivityType" NOT NULL,
    "body" VARCHAR(2000) NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_member_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lead_activities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "follow_ups" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "due_at" TIMESTAMPTZ(3) NOT NULL,
    "note" VARCHAR(500),
    "status" "FollowUpStatus" NOT NULL DEFAULT 'PENDING',
    "outcome" VARCHAR(500),
    "assigned_member_id" UUID NOT NULL,
    "created_by_member_id" UUID NOT NULL,
    "completed_by_member_id" UUID,
    "completed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "follow_ups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "site_visits" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "scheduled_at" TIMESTAMPTZ(3) NOT NULL,
    "status" "SiteVisitStatus" NOT NULL DEFAULT 'SCHEDULED',
    "conducted_by_member_id" UUID,
    "feedback" VARCHAR(1000),
    "completed_at" TIMESTAMPTZ(3),
    "created_by_member_id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "site_visits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customers" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "customer_code" VARCHAR(20) NOT NULL,
    "full_name" VARCHAR(150) NOT NULL,
    "phone" VARCHAR(20) NOT NULL,
    "phone_normalized" VARCHAR(16) NOT NULL,
    "alternate_phone" VARCHAR(20),
    "email" VARCHAR(254),
    "email_normalized" VARCHAR(254),
    "date_of_birth" DATE,
    "occupation" VARCHAR(100),
    "address_line" VARCHAR(300),
    "city" VARCHAR(100),
    "state" VARCHAR(100),
    "pincode" VARCHAR(10),
    "notes" VARCHAR(2000),
    "archived_at" TIMESTAMPTZ(3),
    "created_by_member_id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "customers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_kyc" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "pan_masked" VARCHAR(10),
    "pan_encrypted" VARCHAR(200),
    "aadhaar_last4" CHAR(4),
    "status" "KycStatus" NOT NULL DEFAULT 'PENDING',
    "rejection_reason" VARCHAR(300),
    "verified_by_member_id" UUID,
    "verified_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "customer_kyc_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "lead_sources_organization_id_name_key" ON "lead_sources"("organization_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "lead_sources_organization_id_id_key" ON "lead_sources"("organization_id", "id");

-- CreateIndex
CREATE INDEX "leads_organization_id_phone_normalized_idx" ON "leads"("organization_id", "phone_normalized");

-- CreateIndex
CREATE INDEX "leads_organization_id_email_normalized_idx" ON "leads"("organization_id", "email_normalized");

-- CreateIndex
CREATE INDEX "leads_organization_id_status_idx" ON "leads"("organization_id", "status");

-- CreateIndex
CREATE INDEX "leads_organization_id_assigned_member_id_status_idx" ON "leads"("organization_id", "assigned_member_id", "status");

-- CreateIndex
CREATE INDEX "leads_organization_id_project_id_status_idx" ON "leads"("organization_id", "project_id", "status");

-- CreateIndex
CREATE INDEX "leads_organization_id_customer_id_idx" ON "leads"("organization_id", "customer_id");

-- CreateIndex
CREATE INDEX "leads_organization_id_next_follow_up_at_idx" ON "leads"("organization_id", "next_follow_up_at");

-- CreateIndex
CREATE UNIQUE INDEX "leads_organization_id_id_key" ON "leads"("organization_id", "id");

-- CreateIndex
CREATE INDEX "lead_activities_organization_id_lead_id_occurred_at_idx" ON "lead_activities"("organization_id", "lead_id", "occurred_at");

-- CreateIndex
CREATE UNIQUE INDEX "lead_activities_organization_id_id_key" ON "lead_activities"("organization_id", "id");

-- CreateIndex
CREATE INDEX "follow_ups_organization_id_lead_id_idx" ON "follow_ups"("organization_id", "lead_id");

-- CreateIndex
CREATE INDEX "follow_ups_organization_id_assigned_member_id_status_due_at_idx" ON "follow_ups"("organization_id", "assigned_member_id", "status", "due_at");

-- CreateIndex
CREATE INDEX "follow_ups_organization_id_status_due_at_idx" ON "follow_ups"("organization_id", "status", "due_at");

-- CreateIndex
CREATE UNIQUE INDEX "follow_ups_organization_id_id_key" ON "follow_ups"("organization_id", "id");

-- CreateIndex
CREATE INDEX "site_visits_organization_id_lead_id_idx" ON "site_visits"("organization_id", "lead_id");

-- CreateIndex
CREATE INDEX "site_visits_organization_id_project_id_scheduled_at_idx" ON "site_visits"("organization_id", "project_id", "scheduled_at");

-- CreateIndex
CREATE INDEX "site_visits_organization_id_status_scheduled_at_idx" ON "site_visits"("organization_id", "status", "scheduled_at");

-- CreateIndex
CREATE UNIQUE INDEX "site_visits_organization_id_id_key" ON "site_visits"("organization_id", "id");

-- CreateIndex
CREATE INDEX "customers_organization_id_phone_normalized_idx" ON "customers"("organization_id", "phone_normalized");

-- CreateIndex
CREATE INDEX "customers_organization_id_email_normalized_idx" ON "customers"("organization_id", "email_normalized");

-- CreateIndex
CREATE INDEX "customers_organization_id_archived_at_idx" ON "customers"("organization_id", "archived_at");

-- CreateIndex
CREATE UNIQUE INDEX "customers_organization_id_customer_code_key" ON "customers"("organization_id", "customer_code");

-- CreateIndex
CREATE UNIQUE INDEX "customers_organization_id_id_key" ON "customers"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "customer_kyc_organization_id_customer_id_key" ON "customer_kyc"("organization_id", "customer_id");

-- CreateIndex
CREATE UNIQUE INDEX "customer_kyc_organization_id_id_key" ON "customer_kyc"("organization_id", "id");

-- AddForeignKey
ALTER TABLE "document_sequences" ADD CONSTRAINT "document_sequences_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lead_sources" ADD CONSTRAINT "lead_sources_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_organization_id_source_id_fkey" FOREIGN KEY ("organization_id", "source_id") REFERENCES "lead_sources"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_organization_id_project_id_fkey" FOREIGN KEY ("organization_id", "project_id") REFERENCES "projects"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_organization_id_assigned_member_id_fkey" FOREIGN KEY ("organization_id", "assigned_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_organization_id_created_by_member_id_fkey" FOREIGN KEY ("organization_id", "created_by_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_organization_id_customer_id_fkey" FOREIGN KEY ("organization_id", "customer_id") REFERENCES "customers"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "lead_activities" ADD CONSTRAINT "lead_activities_organization_id_lead_id_fkey" FOREIGN KEY ("organization_id", "lead_id") REFERENCES "leads"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "lead_activities" ADD CONSTRAINT "lead_activities_organization_id_created_by_member_id_fkey" FOREIGN KEY ("organization_id", "created_by_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "follow_ups" ADD CONSTRAINT "follow_ups_organization_id_lead_id_fkey" FOREIGN KEY ("organization_id", "lead_id") REFERENCES "leads"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "follow_ups" ADD CONSTRAINT "follow_ups_organization_id_assigned_member_id_fkey" FOREIGN KEY ("organization_id", "assigned_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "follow_ups" ADD CONSTRAINT "follow_ups_organization_id_created_by_member_id_fkey" FOREIGN KEY ("organization_id", "created_by_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "follow_ups" ADD CONSTRAINT "follow_ups_organization_id_completed_by_member_id_fkey" FOREIGN KEY ("organization_id", "completed_by_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "site_visits" ADD CONSTRAINT "site_visits_organization_id_lead_id_fkey" FOREIGN KEY ("organization_id", "lead_id") REFERENCES "leads"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "site_visits" ADD CONSTRAINT "site_visits_organization_id_project_id_fkey" FOREIGN KEY ("organization_id", "project_id") REFERENCES "projects"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "site_visits" ADD CONSTRAINT "site_visits_organization_id_conducted_by_member_id_fkey" FOREIGN KEY ("organization_id", "conducted_by_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "site_visits" ADD CONSTRAINT "site_visits_organization_id_created_by_member_id_fkey" FOREIGN KEY ("organization_id", "created_by_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "customers" ADD CONSTRAINT "customers_organization_id_created_by_member_id_fkey" FOREIGN KEY ("organization_id", "created_by_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "customer_kyc" ADD CONSTRAINT "customer_kyc_organization_id_customer_id_fkey" FOREIGN KEY ("organization_id", "customer_id") REFERENCES "customers"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "customer_kyc" ADD CONSTRAINT "customer_kyc_organization_id_verified_by_member_id_fkey" FOREIGN KEY ("organization_id", "verified_by_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;



-- ═══════════════════════════════════════════════════════════════════════════════
-- SECURITY & INTEGRITY LAYER (hand-written)
-- ═══════════════════════════════════════════════════════════════════════════════

-- 1. Tenant isolation on every new table.
SELECT buildora_apply_tenant_rls('document_sequences');
SELECT buildora_apply_tenant_rls('lead_sources');
SELECT buildora_apply_tenant_rls('leads');
SELECT buildora_apply_tenant_rls('lead_activities');
SELECT buildora_apply_tenant_rls('follow_ups');
SELECT buildora_apply_tenant_rls('site_visits');
SELECT buildora_apply_tenant_rls('customers');
SELECT buildora_apply_tenant_rls('customer_kyc');

-- 2. Data rules the database enforces whatever the application does.
ALTER TABLE document_sequences
  ADD CONSTRAINT document_sequences_next_value_positive CHECK (next_value >= 1);
ALTER TABLE lead_sources
  ADD CONSTRAINT lead_sources_name_not_blank CHECK (btrim(name) <> '');
ALTER TABLE leads
  ADD CONSTRAINT leads_name_not_blank CHECK (btrim(full_name) <> ''),
  ADD CONSTRAINT leads_budget_valid CHECK (
    (budget_min IS NULL OR budget_min >= 0) AND
    (budget_max IS NULL OR budget_max >= 0) AND
    (budget_min IS NULL OR budget_max IS NULL OR budget_min <= budget_max)),
  ADD CONSTRAINT leads_lost_needs_reason CHECK (
    status <> 'LOST' OR (lost_reason IS NOT NULL AND btrim(lost_reason) <> '')),
  ADD CONSTRAINT leads_conversion_consistent CHECK ((customer_id IS NULL) = (converted_at IS NULL));
ALTER TABLE lead_activities
  ADD CONSTRAINT lead_activities_body_not_blank CHECK (btrim(body) <> '');
ALTER TABLE follow_ups
  ADD CONSTRAINT follow_ups_completion_consistent CHECK (
    (status = 'PENDING' AND completed_at IS NULL) OR
    (status <> 'PENDING' AND completed_at IS NOT NULL));
ALTER TABLE site_visits
  ADD CONSTRAINT site_visits_completion_consistent CHECK (
    (status = 'COMPLETED') = (completed_at IS NOT NULL));
ALTER TABLE customers
  ADD CONSTRAINT customers_name_not_blank CHECK (btrim(full_name) <> '');
ALTER TABLE customer_kyc
  ADD CONSTRAINT customer_kyc_pan_pair CHECK ((pan_masked IS NULL) = (pan_encrypted IS NULL)),
  ADD CONSTRAINT customer_kyc_aadhaar_last4_digits CHECK (
    aadhaar_last4 IS NULL OR aadhaar_last4 ~ '^[0-9]{4}$'),
  ADD CONSTRAINT customer_kyc_verified_consistent CHECK (
    status <> 'VERIFIED' OR (verified_at IS NOT NULL AND verified_by_member_id IS NOT NULL)),
  ADD CONSTRAINT customer_kyc_rejected_needs_reason CHECK (
    status <> 'REJECTED' OR (rejection_reason IS NOT NULL AND btrim(rejection_reason) <> ''));

-- 3. Default lead sources for organizations that already exist (new organizations get
--    them from the organizations service). RLS is forced, so set the tenant per org.
DO $$
DECLARE
  org record;
BEGIN
  FOR org IN SELECT id FROM organizations LOOP
    PERFORM set_config('app.org_id', org.id::text, true);
    INSERT INTO lead_sources (id, organization_id, name, sort_order, updated_at)
    SELECT gen_random_uuid(), org.id, s.name, s.ord, now()
    FROM (VALUES ('Walk-in', 1), ('Website', 2), ('Phone enquiry', 3), ('Referral', 4),
                 ('Channel partner', 5), ('Property portal', 6), ('Social media', 7),
                 ('Newspaper / hoarding', 8), ('Other', 9)) AS s(name, ord)
    ON CONFLICT (organization_id, name) DO NOTHING;
  END LOOP;
  PERFORM set_config('app.org_id', '', true);
END
$$;

-- 4. Privileges for the application role.
GRANT SELECT, INSERT, UPDATE ON document_sequences, lead_sources, leads, follow_ups,
  site_visits, customers, customer_kyc TO buildora_app;
GRANT SELECT, INSERT, DELETE ON lead_activities TO buildora_app;
-- Leads are soft-deleted, customers archived, sources deactivated; timeline entries are
-- never edited (only deleted by their author within 24 hours, audited).
REVOKE DELETE ON document_sequences, lead_sources, leads, follow_ups, site_visits, customers,
  customer_kyc FROM buildora_app;
REVOKE UPDATE ON lead_activities FROM buildora_app;
REVOKE TRUNCATE ON document_sequences, lead_sources, leads, lead_activities, follow_ups,
  site_visits, customers, customer_kyc FROM buildora_app;
