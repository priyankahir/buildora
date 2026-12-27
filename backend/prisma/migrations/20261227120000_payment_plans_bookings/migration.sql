-- CreateEnum
CREATE TYPE "PlanTrigger" AS ENUM ('ON_BOOKING', 'DAYS_AFTER_BOOKING', 'ON_STAGE');

-- CreateEnum
CREATE TYPE "BookingStatus" AS ENUM ('ON_HOLD', 'PENDING_APPROVAL', 'CONFIRMED', 'AGREEMENT_SIGNED', 'REGISTERED', 'CANCELLED', 'TRANSFERRED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "PriceComponentType" AS ENUM ('BASE', 'FLOOR_RISE', 'PLC', 'PARKING', 'CLUB_MEMBERSHIP', 'MAINTENANCE_DEPOSIT', 'LEGAL', 'DEVELOPMENT', 'OTHER');

-- CreateEnum
CREATE TYPE "ScheduleItemStatus" AS ENUM ('PENDING', 'DEMANDED', 'PARTIALLY_PAID', 'PAID', 'WAIVED', 'CANCELLED');

-- CreateTable
CREATE TABLE "payment_plans" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "project_id" UUID,
    "name" VARCHAR(100) NOT NULL,
    "description" VARCHAR(500),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by_member_id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "payment_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_plan_milestones" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "sort_order" SMALLINT NOT NULL,
    "label" VARCHAR(100) NOT NULL,
    "percentage" DECIMAL(9,4) NOT NULL,
    "trigger" "PlanTrigger" NOT NULL,
    "days_after" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_plan_milestones_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bookings" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "unit_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "booking_number" VARCHAR(30) NOT NULL,
    "status" "BookingStatus" NOT NULL DEFAULT 'ON_HOLD',
    "hold_expires_at" TIMESTAMPTZ(3),
    "lead_id" UUID,
    "sales_member_id" UUID,
    "channel_partner_name" VARCHAR(150),
    "list_price" DECIMAL(18,2),
    "discount_amount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "discount_reason" VARCHAR(300),
    "gst_amount" DECIMAL(18,2),
    "agreement_value" DECIMAL(18,2),
    "booking_amount" DECIMAL(18,2),
    "booking_amount_reference" VARCHAR(100),
    "payment_plan_id" UUID,
    "payment_plan_name" VARCHAR(100),
    "held_by_member_id" UUID NOT NULL,
    "confirmation_requested_at" TIMESTAMPTZ(3),
    "confirmed_at" TIMESTAMPTZ(3),
    "decided_by_member_id" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "agreement_date" DATE,
    "agreement_number" VARCHAR(60),
    "registration_date" DATE,
    "registration_number" VARCHAR(60),
    "closed_at" TIMESTAMPTZ(3),
    "transferred_from_id" UUID,
    "notes" VARCHAR(1000),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "bookings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking_price_components" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "component_type" "PriceComponentType" NOT NULL,
    "label" VARCHAR(100) NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "discount_amount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "gst_rate" DECIMAL(5,2) NOT NULL,
    "gst_amount" DECIMAL(18,2) NOT NULL,
    "sort_order" SMALLINT NOT NULL,

    CONSTRAINT "booking_price_components_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking_applicants" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "position" SMALLINT NOT NULL,
    "relation" VARCHAR(60),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "booking_applicants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking_schedule_items" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "sort_order" SMALLINT NOT NULL,
    "label" VARCHAR(100) NOT NULL,
    "percentage" DECIMAL(9,4) NOT NULL,
    "trigger" "PlanTrigger" NOT NULL,
    "days_after" INTEGER,
    "due_date" DATE,
    "amount" DECIMAL(18,2) NOT NULL,
    "gst_amount" DECIMAL(18,2) NOT NULL,
    "paid_amount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "status" "ScheduleItemStatus" NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "booking_schedule_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking_events" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "from_status" "BookingStatus",
    "to_status" "BookingStatus" NOT NULL,
    "note" VARCHAR(500),
    "actor_member_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "booking_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking_cancellations" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "status_before" "BookingStatus" NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "amount_paid" DECIMAL(18,2) NOT NULL,
    "deduction_amount" DECIMAL(18,2) NOT NULL,
    "refund_amount" DECIMAL(18,2) NOT NULL,
    "cancelled_by_member_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "booking_cancellations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking_transfers" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "from_booking_id" UUID NOT NULL,
    "to_booking_id" UUID NOT NULL,
    "from_customer_id" UUID NOT NULL,
    "to_customer_id" UUID NOT NULL,
    "transfer_fee" DECIMAL(18,2) NOT NULL,
    "reason" VARCHAR(500),
    "transferred_by_member_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "booking_transfers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "payment_plans_organization_id_project_id_idx" ON "payment_plans"("organization_id", "project_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_plans_organization_id_id_key" ON "payment_plans"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_plan_milestones_organization_id_plan_id_sort_order_key" ON "payment_plan_milestones"("organization_id", "plan_id", "sort_order");

-- CreateIndex
CREATE UNIQUE INDEX "payment_plan_milestones_organization_id_id_key" ON "payment_plan_milestones"("organization_id", "id");

-- CreateIndex
CREATE INDEX "bookings_organization_id_unit_id_idx" ON "bookings"("organization_id", "unit_id");

-- CreateIndex
CREATE INDEX "bookings_organization_id_project_id_status_idx" ON "bookings"("organization_id", "project_id", "status");

-- CreateIndex
CREATE INDEX "bookings_organization_id_customer_id_idx" ON "bookings"("organization_id", "customer_id");

-- CreateIndex
CREATE INDEX "bookings_organization_id_lead_id_idx" ON "bookings"("organization_id", "lead_id");

-- CreateIndex
CREATE INDEX "bookings_organization_id_status_hold_expires_at_idx" ON "bookings"("organization_id", "status", "hold_expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "bookings_organization_id_booking_number_key" ON "bookings"("organization_id", "booking_number");

-- CreateIndex
CREATE UNIQUE INDEX "bookings_organization_id_id_key" ON "bookings"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "bookings_organization_id_transferred_from_id_key" ON "bookings"("organization_id", "transferred_from_id");

-- CreateIndex
CREATE INDEX "booking_price_components_organization_id_booking_id_idx" ON "booking_price_components"("organization_id", "booking_id");

-- CreateIndex
CREATE UNIQUE INDEX "booking_price_components_organization_id_id_key" ON "booking_price_components"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "booking_applicants_organization_id_booking_id_customer_id_key" ON "booking_applicants"("organization_id", "booking_id", "customer_id");

-- CreateIndex
CREATE UNIQUE INDEX "booking_applicants_organization_id_booking_id_position_key" ON "booking_applicants"("organization_id", "booking_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "booking_applicants_organization_id_id_key" ON "booking_applicants"("organization_id", "id");

-- CreateIndex
CREATE INDEX "booking_schedule_items_organization_id_status_due_date_idx" ON "booking_schedule_items"("organization_id", "status", "due_date");

-- CreateIndex
CREATE UNIQUE INDEX "booking_schedule_items_organization_id_booking_id_sort_orde_key" ON "booking_schedule_items"("organization_id", "booking_id", "sort_order");

-- CreateIndex
CREATE UNIQUE INDEX "booking_schedule_items_organization_id_id_key" ON "booking_schedule_items"("organization_id", "id");

-- CreateIndex
CREATE INDEX "booking_events_organization_id_booking_id_idx" ON "booking_events"("organization_id", "booking_id");

-- CreateIndex
CREATE UNIQUE INDEX "booking_events_organization_id_id_key" ON "booking_events"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "booking_cancellations_organization_id_booking_id_key" ON "booking_cancellations"("organization_id", "booking_id");

-- CreateIndex
CREATE UNIQUE INDEX "booking_cancellations_organization_id_id_key" ON "booking_cancellations"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "booking_transfers_organization_id_from_booking_id_key" ON "booking_transfers"("organization_id", "from_booking_id");

-- CreateIndex
CREATE UNIQUE INDEX "booking_transfers_organization_id_to_booking_id_key" ON "booking_transfers"("organization_id", "to_booking_id");

-- CreateIndex
CREATE UNIQUE INDEX "booking_transfers_organization_id_id_key" ON "booking_transfers"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "property_units_organization_id_project_id_id_key" ON "property_units"("organization_id", "project_id", "id");

-- AddForeignKey
ALTER TABLE "payment_plans" ADD CONSTRAINT "payment_plans_organization_id_project_id_fkey" FOREIGN KEY ("organization_id", "project_id") REFERENCES "projects"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payment_plans" ADD CONSTRAINT "payment_plans_organization_id_created_by_member_id_fkey" FOREIGN KEY ("organization_id", "created_by_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payment_plan_milestones" ADD CONSTRAINT "payment_plan_milestones_organization_id_plan_id_fkey" FOREIGN KEY ("organization_id", "plan_id") REFERENCES "payment_plans"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_organization_id_project_id_fkey" FOREIGN KEY ("organization_id", "project_id") REFERENCES "projects"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_organization_id_project_id_unit_id_fkey" FOREIGN KEY ("organization_id", "project_id", "unit_id") REFERENCES "property_units"("organization_id", "project_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_organization_id_customer_id_fkey" FOREIGN KEY ("organization_id", "customer_id") REFERENCES "customers"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_organization_id_lead_id_fkey" FOREIGN KEY ("organization_id", "lead_id") REFERENCES "leads"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_organization_id_sales_member_id_fkey" FOREIGN KEY ("organization_id", "sales_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_organization_id_held_by_member_id_fkey" FOREIGN KEY ("organization_id", "held_by_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_organization_id_decided_by_member_id_fkey" FOREIGN KEY ("organization_id", "decided_by_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_organization_id_payment_plan_id_fkey" FOREIGN KEY ("organization_id", "payment_plan_id") REFERENCES "payment_plans"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_organization_id_transferred_from_id_fkey" FOREIGN KEY ("organization_id", "transferred_from_id") REFERENCES "bookings"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "booking_price_components" ADD CONSTRAINT "booking_price_components_organization_id_booking_id_fkey" FOREIGN KEY ("organization_id", "booking_id") REFERENCES "bookings"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "booking_applicants" ADD CONSTRAINT "booking_applicants_organization_id_booking_id_fkey" FOREIGN KEY ("organization_id", "booking_id") REFERENCES "bookings"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "booking_applicants" ADD CONSTRAINT "booking_applicants_organization_id_customer_id_fkey" FOREIGN KEY ("organization_id", "customer_id") REFERENCES "customers"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "booking_schedule_items" ADD CONSTRAINT "booking_schedule_items_organization_id_booking_id_fkey" FOREIGN KEY ("organization_id", "booking_id") REFERENCES "bookings"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "booking_events" ADD CONSTRAINT "booking_events_organization_id_booking_id_fkey" FOREIGN KEY ("organization_id", "booking_id") REFERENCES "bookings"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "booking_events" ADD CONSTRAINT "booking_events_organization_id_actor_member_id_fkey" FOREIGN KEY ("organization_id", "actor_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "booking_cancellations" ADD CONSTRAINT "booking_cancellations_organization_id_booking_id_fkey" FOREIGN KEY ("organization_id", "booking_id") REFERENCES "bookings"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "booking_cancellations" ADD CONSTRAINT "booking_cancellations_organization_id_cancelled_by_member__fkey" FOREIGN KEY ("organization_id", "cancelled_by_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "booking_transfers" ADD CONSTRAINT "booking_transfers_organization_id_from_booking_id_fkey" FOREIGN KEY ("organization_id", "from_booking_id") REFERENCES "bookings"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "booking_transfers" ADD CONSTRAINT "booking_transfers_organization_id_to_booking_id_fkey" FOREIGN KEY ("organization_id", "to_booking_id") REFERENCES "bookings"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "booking_transfers" ADD CONSTRAINT "booking_transfers_organization_id_from_customer_id_fkey" FOREIGN KEY ("organization_id", "from_customer_id") REFERENCES "customers"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "booking_transfers" ADD CONSTRAINT "booking_transfers_organization_id_to_customer_id_fkey" FOREIGN KEY ("organization_id", "to_customer_id") REFERENCES "customers"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "booking_transfers" ADD CONSTRAINT "booking_transfers_organization_id_transferred_by_member_id_fkey" FOREIGN KEY ("organization_id", "transferred_by_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- ═══════════════════════════════════════════════════════════════════════════════
-- SECURITY & INTEGRITY LAYER (hand-written)
-- ═══════════════════════════════════════════════════════════════════════════════

-- 1. Tenant isolation on every new table.
SELECT buildora_apply_tenant_rls('payment_plans');
SELECT buildora_apply_tenant_rls('payment_plan_milestones');
SELECT buildora_apply_tenant_rls('bookings');
SELECT buildora_apply_tenant_rls('booking_price_components');
SELECT buildora_apply_tenant_rls('booking_applicants');
SELECT buildora_apply_tenant_rls('booking_schedule_items');
SELECT buildora_apply_tenant_rls('booking_events');
SELECT buildora_apply_tenant_rls('booking_cancellations');
SELECT buildora_apply_tenant_rls('booking_transfers');

-- 2. THE double-booking guard: at most one live booking per unit, whatever the
--    application does (docs/DATABASE_SCHEMA.md §5.2, §8). TRANSFERRED is not live, so a
--    transfer can open the successor booking in the same transaction.
CREATE UNIQUE INDEX bookings_one_live_per_unit
  ON bookings (organization_id, unit_id)
  WHERE status IN ('ON_HOLD', 'PENDING_APPROVAL', 'CONFIRMED', 'AGREEMENT_SIGNED', 'REGISTERED');

-- 3. Data rules the database enforces whatever the application does.
ALTER TABLE payment_plans
  ADD CONSTRAINT payment_plans_name_not_blank CHECK (btrim(name) <> '');
CREATE UNIQUE INDEX payment_plans_name_unique ON payment_plans (organization_id, lower(name));
ALTER TABLE payment_plan_milestones
  ADD CONSTRAINT payment_plan_milestones_label_not_blank CHECK (btrim(label) <> ''),
  ADD CONSTRAINT payment_plan_milestones_percentage_range CHECK (percentage > 0 AND percentage <= 100),
  ADD CONSTRAINT payment_plan_milestones_days_consistent CHECK (
    (trigger = 'DAYS_AFTER_BOOKING') = (days_after IS NOT NULL)),
  ADD CONSTRAINT payment_plan_milestones_days_range CHECK (
    days_after IS NULL OR (days_after >= 0 AND days_after <= 3650));

ALTER TABLE bookings
  ADD CONSTRAINT bookings_hold_needs_expiry CHECK (status <> 'ON_HOLD' OR hold_expires_at IS NOT NULL),
  ADD CONSTRAINT bookings_amounts_valid CHECK (
    discount_amount >= 0 AND
    (list_price IS NULL OR list_price >= 0) AND
    (gst_amount IS NULL OR gst_amount >= 0) AND
    (agreement_value IS NULL OR agreement_value >= 0) AND
    (booking_amount IS NULL OR booking_amount >= 0) AND
    (list_price IS NULL OR discount_amount <= list_price)),
  ADD CONSTRAINT bookings_agreement_value_consistent CHECK (
    agreement_value IS NULL OR
    (list_price IS NOT NULL AND gst_amount IS NOT NULL AND
     agreement_value = list_price - discount_amount + gst_amount)),
  ADD CONSTRAINT bookings_priced_when_requested CHECK (
    status IN ('ON_HOLD', 'EXPIRED') OR
    (status = 'CANCELLED' AND confirmation_requested_at IS NULL) OR
    (agreement_value IS NOT NULL AND confirmation_requested_at IS NOT NULL)),
  ADD CONSTRAINT bookings_confirmed_at_set CHECK (
    status NOT IN ('CONFIRMED', 'AGREEMENT_SIGNED', 'REGISTERED', 'TRANSFERRED') OR
    confirmed_at IS NOT NULL),
  ADD CONSTRAINT bookings_agreement_recorded CHECK (
    status NOT IN ('AGREEMENT_SIGNED', 'REGISTERED') OR agreement_date IS NOT NULL),
  ADD CONSTRAINT bookings_registration_recorded CHECK (
    status <> 'REGISTERED' OR registration_date IS NOT NULL),
  ADD CONSTRAINT bookings_closed_consistent CHECK (
    (status IN ('CANCELLED', 'TRANSFERRED', 'EXPIRED')) = (closed_at IS NOT NULL)),
  ADD CONSTRAINT bookings_not_own_successor CHECK (transferred_from_id IS NULL OR transferred_from_id <> id);

ALTER TABLE booking_price_components
  ADD CONSTRAINT booking_price_components_amounts_valid CHECK (
    amount >= 0 AND discount_amount >= 0 AND discount_amount <= amount AND gst_amount >= 0 AND
    gst_rate >= 0 AND gst_rate <= 100);
ALTER TABLE booking_applicants
  ADD CONSTRAINT booking_applicants_position_range CHECK (position BETWEEN 2 AND 10);
ALTER TABLE booking_schedule_items
  ADD CONSTRAINT booking_schedule_items_amounts_valid CHECK (
    amount >= 0 AND gst_amount >= 0 AND paid_amount >= 0 AND
    percentage > 0 AND percentage <= 100),
  ADD CONSTRAINT booking_schedule_items_days_consistent CHECK (
    (trigger = 'DAYS_AFTER_BOOKING') = (days_after IS NOT NULL));
ALTER TABLE booking_cancellations
  ADD CONSTRAINT booking_cancellations_reason_not_blank CHECK (btrim(reason) <> ''),
  ADD CONSTRAINT booking_cancellations_amounts_valid CHECK (
    amount_paid >= 0 AND deduction_amount >= 0 AND refund_amount >= 0 AND
    refund_amount = greatest(amount_paid - deduction_amount, 0));
ALTER TABLE booking_transfers
  ADD CONSTRAINT booking_transfers_fee_valid CHECK (transfer_fee >= 0),
  ADD CONSTRAINT booking_transfers_new_owner CHECK (from_customer_id <> to_customer_id),
  ADD CONSTRAINT booking_transfers_distinct_bookings CHECK (from_booking_id <> to_booking_id);

-- 4. Privileges for the application role.
GRANT SELECT, INSERT, UPDATE ON payment_plans, bookings, booking_schedule_items TO buildora_app;
GRANT SELECT, INSERT, DELETE ON payment_plan_milestones TO buildora_app;
GRANT SELECT, INSERT ON booking_price_components, booking_applicants, booking_events,
  booking_cancellations, booking_transfers TO buildora_app;
-- Plans are deactivated, bookings close (CANCELLED / EXPIRED / TRANSFERRED) — never
-- deleted. Price lines, applicants, history, cancellations and transfers are written once.
-- Plan instalments are replaced as a whole when a plan is edited (bookings keep copies).
REVOKE DELETE ON payment_plans, bookings, booking_schedule_items, booking_price_components,
  booking_applicants, booking_events, booking_cancellations, booking_transfers FROM buildora_app;
REVOKE UPDATE ON payment_plan_milestones, booking_price_components, booking_applicants,
  booking_events, booking_cancellations, booking_transfers FROM buildora_app;
REVOKE TRUNCATE ON payment_plans, payment_plan_milestones, bookings, booking_price_components,
  booking_applicants, booking_schedule_items, booking_events, booking_cancellations,
  booking_transfers FROM buildora_app;
