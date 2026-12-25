-- CreateEnum
CREATE TYPE "ProjectType" AS ENUM ('RESIDENTIAL', 'COMMERCIAL', 'MIXED_USE', 'PLOTTED', 'VILLAS');

-- CreateEnum
CREATE TYPE "ProjectStatus" AS ENUM ('PLANNING', 'UNDER_CONSTRUCTION', 'READY_TO_MOVE', 'COMPLETED');

-- CreateEnum
CREATE TYPE "BuildingKind" AS ENUM ('TOWER', 'WING', 'BLOCK', 'SECTOR', 'ROW');

-- CreateEnum
CREATE TYPE "UnitType" AS ENUM ('APARTMENT', 'PENTHOUSE', 'SHOP', 'OFFICE', 'PLOT', 'VILLA', 'ROW_HOUSE', 'OTHER');

-- CreateEnum
CREATE TYPE "AreaUnit" AS ENUM ('SQFT', 'SQM', 'SQYD');

-- CreateEnum
CREATE TYPE "Facing" AS ENUM ('NORTH', 'SOUTH', 'EAST', 'WEST', 'NORTH_EAST', 'NORTH_WEST', 'SOUTH_EAST', 'SOUTH_WEST');

-- CreateEnum
CREATE TYPE "UnitStatus" AS ENUM ('AVAILABLE', 'BLOCKED', 'ON_HOLD', 'BOOKED', 'SOLD', 'NOT_FOR_SALE');

-- CreateEnum
CREATE TYPE "ChargeType" AS ENUM ('FLOOR_RISE', 'PLC', 'PARKING', 'CLUB_MEMBERSHIP', 'MAINTENANCE_DEPOSIT', 'LEGAL', 'DEVELOPMENT', 'OTHER');

-- DropIndex
DROP INDEX "member_roles_member_id_role_id_key";

-- AlterTable
ALTER TABLE "member_roles" ADD COLUMN     "project_id" UUID;

-- CreateTable
CREATE TABLE "projects" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "project_type" "ProjectType" NOT NULL,
    "status" "ProjectStatus" NOT NULL DEFAULT 'PLANNING',
    "address_line" VARCHAR(300),
    "city" VARCHAR(100),
    "state" VARCHAR(100),
    "pincode" VARCHAR(10),
    "rera_number" VARCHAR(50),
    "launch_date" DATE,
    "expected_completion_date" DATE,
    "description" VARCHAR(2000),
    "archived_at" TIMESTAMPTZ(3),
    "created_by_member_id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "projects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "buildings" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "kind" "BuildingKind" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "buildings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "floors" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "building_id" UUID NOT NULL,
    "level" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "floors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "property_units" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "building_id" UUID NOT NULL,
    "floor_id" UUID NOT NULL,
    "unit_number" VARCHAR(30) NOT NULL,
    "unit_type" "UnitType" NOT NULL,
    "configuration" VARCHAR(30),
    "carpet_area" DECIMAL(12,3),
    "built_up_area" DECIMAL(12,3),
    "super_built_up_area" DECIMAL(12,3),
    "plot_area" DECIMAL(12,3),
    "area_unit" "AreaUnit" NOT NULL DEFAULT 'SQFT',
    "facing" "Facing",
    "base_price" DECIMAL(18,2) NOT NULL,
    "base_gst_rate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "floor_price" DECIMAL(18,2),
    "status" "UnitStatus" NOT NULL DEFAULT 'AVAILABLE',
    "status_reason" VARCHAR(300),
    "notes" VARCHAR(1000),
    "archived_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "property_units_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "unit_charges" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "unit_id" UUID NOT NULL,
    "charge_type" "ChargeType" NOT NULL,
    "label" VARCHAR(100) NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "gst_rate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "unit_charges_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "projects_organization_id_archived_at_idx" ON "projects"("organization_id", "archived_at");

-- CreateIndex
CREATE UNIQUE INDEX "projects_organization_id_code_key" ON "projects"("organization_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "projects_organization_id_id_key" ON "projects"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "buildings_organization_id_project_id_code_key" ON "buildings"("organization_id", "project_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "buildings_organization_id_id_key" ON "buildings"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "buildings_organization_id_project_id_id_key" ON "buildings"("organization_id", "project_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "floors_building_id_level_key" ON "floors"("building_id", "level");

-- CreateIndex
CREATE UNIQUE INDEX "floors_organization_id_id_key" ON "floors"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "floors_organization_id_building_id_id_key" ON "floors"("organization_id", "building_id", "id");

-- CreateIndex
CREATE INDEX "property_units_organization_id_project_id_status_idx" ON "property_units"("organization_id", "project_id", "status");

-- CreateIndex
CREATE INDEX "property_units_organization_id_building_id_floor_id_idx" ON "property_units"("organization_id", "building_id", "floor_id");

-- CreateIndex
CREATE UNIQUE INDEX "property_units_organization_id_building_id_unit_number_key" ON "property_units"("organization_id", "building_id", "unit_number");

-- CreateIndex
CREATE UNIQUE INDEX "property_units_organization_id_id_key" ON "property_units"("organization_id", "id");

-- CreateIndex
CREATE INDEX "unit_charges_organization_id_unit_id_idx" ON "unit_charges"("organization_id", "unit_id");

-- CreateIndex
CREATE UNIQUE INDEX "unit_charges_organization_id_id_key" ON "unit_charges"("organization_id", "id");

-- CreateIndex
CREATE INDEX "member_roles_organization_id_project_id_idx" ON "member_roles"("organization_id", "project_id");

-- CreateIndex
CREATE UNIQUE INDEX "member_roles_member_id_role_id_project_id_key" ON "member_roles"("member_id", "role_id", "project_id");

-- AddForeignKey
ALTER TABLE "member_roles" ADD CONSTRAINT "member_roles_organization_id_project_id_fkey" FOREIGN KEY ("organization_id", "project_id") REFERENCES "projects"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_organization_id_created_by_member_id_fkey" FOREIGN KEY ("organization_id", "created_by_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "buildings" ADD CONSTRAINT "buildings_organization_id_project_id_fkey" FOREIGN KEY ("organization_id", "project_id") REFERENCES "projects"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "floors" ADD CONSTRAINT "floors_organization_id_project_id_building_id_fkey" FOREIGN KEY ("organization_id", "project_id", "building_id") REFERENCES "buildings"("organization_id", "project_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "property_units" ADD CONSTRAINT "property_units_organization_id_project_id_building_id_fkey" FOREIGN KEY ("organization_id", "project_id", "building_id") REFERENCES "buildings"("organization_id", "project_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "property_units" ADD CONSTRAINT "property_units_organization_id_building_id_floor_id_fkey" FOREIGN KEY ("organization_id", "building_id", "floor_id") REFERENCES "floors"("organization_id", "building_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "unit_charges" ADD CONSTRAINT "unit_charges_organization_id_unit_id_fkey" FOREIGN KEY ("organization_id", "unit_id") REFERENCES "property_units"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;



-- ═══════════════════════════════════════════════════════════════════════════════
-- SECURITY & INTEGRITY LAYER (hand-written)
-- ═══════════════════════════════════════════════════════════════════════════════

-- 1. Tenant isolation on every new table.
SELECT buildora_apply_tenant_rls('projects');
SELECT buildora_apply_tenant_rls('buildings');
SELECT buildora_apply_tenant_rls('floors');
SELECT buildora_apply_tenant_rls('property_units');
SELECT buildora_apply_tenant_rls('unit_charges');

-- 2. Data rules the database enforces whatever the application does.
ALTER TABLE floors ADD CONSTRAINT floors_level_range CHECK (level BETWEEN -5 AND 150);
ALTER TABLE property_units
  ADD CONSTRAINT property_units_areas_positive CHECK (
    (carpet_area IS NULL OR carpet_area > 0) AND
    (built_up_area IS NULL OR built_up_area > 0) AND
    (super_built_up_area IS NULL OR super_built_up_area > 0) AND
    (plot_area IS NULL OR plot_area > 0)),
  ADD CONSTRAINT property_units_area_order CHECK (
    (carpet_area IS NULL OR built_up_area IS NULL OR carpet_area <= built_up_area) AND
    (built_up_area IS NULL OR super_built_up_area IS NULL OR built_up_area <= super_built_up_area) AND
    (carpet_area IS NULL OR super_built_up_area IS NULL OR carpet_area <= super_built_up_area)),
  ADD CONSTRAINT property_units_prices_valid CHECK (
    base_price >= 0 AND (floor_price IS NULL OR floor_price >= 0) AND
    base_gst_rate BETWEEN 0 AND 100);
ALTER TABLE unit_charges
  ADD CONSTRAINT unit_charges_amount_valid CHECK (amount >= 0 AND gst_rate BETWEEN 0 AND 100);

-- 3. At most one organization-wide grant of a role per member. (The unique index
--    treats NULL project_id values as distinct, so this trigger covers that case.)
CREATE FUNCTION buildora_member_roles_no_duplicate_org_grant() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  IF NEW.project_id IS NULL AND EXISTS (
    SELECT 1 FROM member_roles
    WHERE member_id = NEW.member_id AND role_id = NEW.role_id
      AND project_id IS NULL AND id <> NEW.id
  ) THEN
    RAISE EXCEPTION 'duplicate organization-wide role grant' USING ERRCODE = 'unique_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER member_roles_no_duplicate_org_grant
  BEFORE INSERT OR UPDATE ON member_roles
  FOR EACH ROW EXECUTE FUNCTION buildora_member_roles_no_duplicate_org_grant();

-- 4. Privileges for the application role.
GRANT SELECT, INSERT, UPDATE ON projects, buildings, floors, property_units TO buildora_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON unit_charges TO buildora_app;
-- Empty buildings (and their floors) may be deleted; projects and units are archived.
GRANT DELETE ON buildings, floors TO buildora_app;
REVOKE DELETE, TRUNCATE ON projects, property_units FROM buildora_app;
REVOKE TRUNCATE ON buildings, floors, unit_charges FROM buildora_app;
