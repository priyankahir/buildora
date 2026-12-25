-- Buildora migration: tenancy foundation (Phase 2).
-- Prisma-generated DDL below, followed by a hand-written security section
-- (Row-Level Security, triggers, grants) that Prisma cannot express.
-- Design: docs/TENANT_ISOLATION.md

-- Extensions (trusted extensions: the database owner may create them; no-op if present).
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- CreateEnum
CREATE TYPE "UserStatus" AS ENUM ('ACTIVE', 'LOCKED', 'DISABLED');

-- CreateEnum
CREATE TYPE "OrganizationStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'CLOSED');

-- CreateEnum
CREATE TYPE "MemberStatus" AS ENUM ('INVITED', 'ACTIVE', 'SUSPENDED', 'REMOVED');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "email" CITEXT NOT NULL,
    "password_hash" TEXT,
    "full_name" VARCHAR(150) NOT NULL,
    "phone" VARCHAR(20),
    "email_verified_at" TIMESTAMPTZ(3),
    "status" "UserStatus" NOT NULL DEFAULT 'ACTIVE',
    "failed_login_count" INTEGER NOT NULL DEFAULT 0,
    "locked_until" TIMESTAMPTZ(3),
    "last_login_at" TIMESTAMPTZ(3),
    "last_organization_id" UUID,
    "mfa_enabled" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organizations" (
    "id" UUID NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "slug" CITEXT NOT NULL,
    "legal_name" VARCHAR(250),
    "status" "OrganizationStatus" NOT NULL DEFAULT 'ACTIVE',
    "gstin" VARCHAR(15),
    "pan" VARCHAR(10),
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "organizations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organization_settings" (
    "organization_id" UUID NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'INR',
    "time_zone" VARCHAR(64) NOT NULL DEFAULT 'Asia/Kolkata',
    "fiscal_year_start_month" SMALLINT NOT NULL DEFAULT 4,
    "reservation_hold_minutes" INTEGER NOT NULL DEFAULT 1440,
    "booking_requires_approval" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "organization_settings_pkey" PRIMARY KEY ("organization_id")
);

-- CreateTable
CREATE TABLE "organization_members" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "status" "MemberStatus" NOT NULL DEFAULT 'INVITED',
    "authz_version" INTEGER NOT NULL DEFAULT 1,
    "joined_at" TIMESTAMPTZ(3),
    "removed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "organization_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "permissions" (
    "key" VARCHAR(100) NOT NULL,
    "module" VARCHAR(50) NOT NULL,
    "description" VARCHAR(300) NOT NULL,
    "is_sensitive" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "permissions_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "roles" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "description" VARCHAR(500),
    "is_system" BOOLEAN NOT NULL DEFAULT false,
    "system_key" VARCHAR(50),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "role_permissions" (
    "organization_id" UUID NOT NULL,
    "role_id" UUID NOT NULL,
    "permission_key" VARCHAR(100) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "role_permissions_pkey" PRIMARY KEY ("role_id","permission_key")
);

-- CreateTable
CREATE TABLE "member_roles" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "role_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "member_roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "security_events" (
    "id" UUID NOT NULL,
    "organization_id" UUID,
    "user_id" UUID,
    "type" VARCHAR(60) NOT NULL,
    "ip" VARCHAR(45),
    "user_agent" VARCHAR(500),
    "request_id" VARCHAR(64),
    "metadata" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "security_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "organizations_slug_key" ON "organizations"("slug");

-- CreateIndex
CREATE INDEX "organization_members_user_id_status_idx" ON "organization_members"("user_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "organization_members_organization_id_user_id_key" ON "organization_members"("organization_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "organization_members_organization_id_id_key" ON "organization_members"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "roles_organization_id_name_key" ON "roles"("organization_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "roles_organization_id_id_key" ON "roles"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "roles_organization_id_system_key_key" ON "roles"("organization_id", "system_key");

-- CreateIndex
CREATE INDEX "role_permissions_organization_id_role_id_idx" ON "role_permissions"("organization_id", "role_id");

-- CreateIndex
CREATE INDEX "role_permissions_permission_key_idx" ON "role_permissions"("permission_key");

-- CreateIndex
CREATE INDEX "member_roles_organization_id_role_id_idx" ON "member_roles"("organization_id", "role_id");

-- CreateIndex
CREATE UNIQUE INDEX "member_roles_member_id_role_id_key" ON "member_roles"("member_id", "role_id");

-- CreateIndex
CREATE UNIQUE INDEX "member_roles_organization_id_id_key" ON "member_roles"("organization_id", "id");

-- CreateIndex
CREATE INDEX "security_events_organization_id_created_at_idx" ON "security_events"("organization_id", "created_at");

-- CreateIndex
CREATE INDEX "security_events_user_id_created_at_idx" ON "security_events"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "security_events_type_created_at_idx" ON "security_events"("type", "created_at");

-- AddForeignKey
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_settings" ADD CONSTRAINT "organization_settings_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_members" ADD CONSTRAINT "organization_members_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organization_members" ADD CONSTRAINT "organization_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "roles" ADD CONSTRAINT "roles_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_organization_id_role_id_fkey" FOREIGN KEY ("organization_id", "role_id") REFERENCES "roles"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_permission_key_fkey" FOREIGN KEY ("permission_key") REFERENCES "permissions"("key") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_roles" ADD CONSTRAINT "member_roles_organization_id_member_id_fkey" FOREIGN KEY ("organization_id", "member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "member_roles" ADD CONSTRAINT "member_roles_organization_id_role_id_fkey" FOREIGN KEY ("organization_id", "role_id") REFERENCES "roles"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- ═══════════════════════════════════════════════════════════════════════════════
-- SECURITY LAYER (hand-written)
-- ═══════════════════════════════════════════════════════════════════════════════

-- 1. Tenant context helpers ----------------------------------------------------
-- The API sets these per transaction with set_config(..., true) (= SET LOCAL), so
-- they vanish at COMMIT/ROLLBACK and can never leak to the next pooled request.
-- NULLIF turns "not set" into NULL, and NULL matches no rows: a missing context
-- FAILS CLOSED (sees nothing, can write nothing).
CREATE FUNCTION buildora_current_org_id() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT NULLIF(current_setting('app.org_id', true), '')::uuid $$;

CREATE FUNCTION buildora_current_user_id() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT NULLIF(current_setting('app.user_id', true), '')::uuid $$;

-- 2. Migration helper: the standard policy for every tenant-owned table ----------
-- Future migrations call: SELECT buildora_apply_tenant_rls('table_name');
CREATE FUNCTION buildora_apply_tenant_rls(target regclass) RETURNS void
  LANGUAGE plpgsql
  AS $$
BEGIN
  EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', target);
  -- FORCE: policies apply even to the table owner.
  EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', target);
  EXECUTE format(
    'CREATE POLICY tenant_isolation ON %s
       USING (organization_id = buildora_current_org_id())
       WITH CHECK (organization_id = buildora_current_org_id())',
    target);
END
$$;
REVOKE ALL ON FUNCTION buildora_apply_tenant_rls(regclass) FROM PUBLIC;

-- 3. Standard tenant tables ------------------------------------------------------
SELECT buildora_apply_tenant_rls('organization_settings');
SELECT buildora_apply_tenant_rls('roles');
SELECT buildora_apply_tenant_rls('role_permissions');
SELECT buildora_apply_tenant_rls('member_roles');

-- 4. organization_members: a user must see their OWN memberships in every
--    organization (to choose a workspace); writes only inside the current org.
ALTER TABLE organization_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE organization_members FORCE ROW LEVEL SECURITY;
CREATE POLICY member_select ON organization_members FOR SELECT
  USING (organization_id = buildora_current_org_id() OR user_id = buildora_current_user_id());
CREATE POLICY member_insert ON organization_members FOR INSERT
  WITH CHECK (organization_id = buildora_current_org_id());
CREATE POLICY member_update ON organization_members FOR UPDATE
  USING (organization_id = buildora_current_org_id())
  WITH CHECK (organization_id = buildora_current_org_id());
-- No DELETE policy (and DELETE is revoked below): members are removed by status.

-- 5. organizations: visible when it is the current org, or the current user is an
--    ACTIVE member of it; writable only as the current org.
ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE organizations FORCE ROW LEVEL SECURITY;
CREATE POLICY organization_select ON organizations FOR SELECT
  USING (
    id = buildora_current_org_id()
    OR EXISTS (
      SELECT 1 FROM organization_members m
      WHERE m.organization_id = organizations.id
        AND m.user_id = buildora_current_user_id()
        AND m.status = 'ACTIVE'
    )
  );
CREATE POLICY organization_insert ON organizations FOR INSERT
  WITH CHECK (id = buildora_current_org_id());
CREATE POLICY organization_update ON organizations FOR UPDATE
  USING (id = buildora_current_org_id())
  WITH CHECK (id = buildora_current_org_id());

-- 6. Permission cache invalidation ---------------------------------------------
-- Any change to a member's roles, a role's permissions, or a member's status bumps
-- organization_members.authz_version. The API keys its permission cache by that
-- version, so changes apply on the very next request — no code can forget this.
CREATE FUNCTION buildora_bump_member_authz() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    UPDATE organization_members SET authz_version = authz_version + 1 WHERE id = NEW.member_id;
  END IF;
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    UPDATE organization_members SET authz_version = authz_version + 1 WHERE id = OLD.member_id;
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER member_roles_bump_authz
  AFTER INSERT OR UPDATE OR DELETE ON member_roles
  FOR EACH ROW EXECUTE FUNCTION buildora_bump_member_authz();

CREATE FUNCTION buildora_bump_role_members_authz() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  UPDATE organization_members SET authz_version = authz_version + 1
  WHERE id IN (
    SELECT member_id FROM member_roles
    WHERE role_id IN (
      CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE NEW.role_id END,
      CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE OLD.role_id END
    )
  );
  RETURN NULL;
END
$$;
CREATE TRIGGER role_permissions_bump_authz
  AFTER INSERT OR UPDATE OR DELETE ON role_permissions
  FOR EACH ROW EXECUTE FUNCTION buildora_bump_role_members_authz();

CREATE FUNCTION buildora_member_status_authz() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    NEW.authz_version := OLD.authz_version + 1;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER organization_members_status_authz
  BEFORE UPDATE ON organization_members
  FOR EACH ROW EXECUTE FUNCTION buildora_member_status_authz();

-- 7. Privileges for the application role (least privilege) ----------------------
-- Explicit grants (do not rely only on default privileges), then narrow them.
GRANT SELECT, INSERT, UPDATE, DELETE ON
  users, organizations, organization_settings, organization_members,
  roles, role_permissions, member_roles
  TO buildora_app;
GRANT SELECT ON permissions TO buildora_app;
GRANT INSERT ON security_events TO buildora_app;

-- Catalogue is seeded by the owner role only.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON permissions FROM buildora_app;
-- Security events are append-only and not readable by the app.
REVOKE SELECT, UPDATE, DELETE, TRUNCATE ON security_events FROM buildora_app;
-- Core records are never hard-deleted by the app (closed / removed by status).
REVOKE DELETE, TRUNCATE ON users, organizations, organization_settings, organization_members FROM buildora_app;
