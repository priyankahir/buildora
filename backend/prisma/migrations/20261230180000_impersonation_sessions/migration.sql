-- CreateEnum
CREATE TYPE "ImpersonationEndReason" AS ENUM ('STOPPED', 'EXPIRED', 'REPLACED', 'MEMBER_UNAVAILABLE');

-- CreateTable
CREATE TABLE "impersonation_sessions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "actor_member_id" UUID NOT NULL,
    "target_member_id" UUID NOT NULL,
    "user_session_id" UUID,
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "ended_at" TIMESTAMPTZ(3),
    "end_reason" "ImpersonationEndReason",

    CONSTRAINT "impersonation_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "impersonation_sessions_organization_id_actor_member_id_idx" ON "impersonation_sessions"("organization_id", "actor_member_id");

-- CreateIndex
CREATE INDEX "impersonation_sessions_organization_id_target_member_id_idx" ON "impersonation_sessions"("organization_id", "target_member_id");

-- CreateIndex
CREATE UNIQUE INDEX "impersonation_sessions_organization_id_id_key" ON "impersonation_sessions"("organization_id", "id");

-- AddForeignKey
ALTER TABLE "impersonation_sessions" ADD CONSTRAINT "impersonation_sessions_organization_id_actor_member_id_fkey" FOREIGN KEY ("organization_id", "actor_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "impersonation_sessions" ADD CONSTRAINT "impersonation_sessions_organization_id_target_member_id_fkey" FOREIGN KEY ("organization_id", "target_member_id") REFERENCES "organization_members"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;



-- ═══════════════════════════════════════════════════════════════════════════════
-- SECURITY & INTEGRITY LAYER (hand-written)
-- Owner "View as member" (read-only impersonation). Additive only: one new table and
-- one enum, no change to existing data, no locks on existing tables beyond the FK
-- validation on an empty table. Rollback: a forward migration dropping both.
-- ═══════════════════════════════════════════════════════════════════════════════

-- 1. Tenant isolation.
SELECT buildora_apply_tenant_rls('impersonation_sessions');

-- 2. Data rules: never yourself, at most 30 minutes, ended rows carry a reason.
ALTER TABLE impersonation_sessions
  ADD CONSTRAINT impersonation_sessions_not_self CHECK (actor_member_id <> target_member_id),
  ADD CONSTRAINT impersonation_sessions_max_30_minutes CHECK (
    expires_at > started_at AND expires_at <= started_at + interval '30 minutes'),
  ADD CONSTRAINT impersonation_sessions_end_consistent CHECK (
    (ended_at IS NULL) = (end_reason IS NULL)),
  ADD CONSTRAINT impersonation_sessions_end_after_start CHECK (
    ended_at IS NULL OR ended_at >= started_at);

-- 3. At most one open session per owner (starting a new one ends the old one first).
--    Partial index: invisible to Prisma, never drop it in a generated diff.
CREATE UNIQUE INDEX impersonation_sessions_one_open_per_actor
  ON impersonation_sessions (organization_id, actor_member_id) WHERE ended_at IS NULL;

-- 4. The log is append-only apart from ending a session once: nothing else may change.
--    Hand-written trigger: invisible to Prisma, never drop it in a generated diff.
CREATE OR REPLACE FUNCTION buildora_impersonation_session_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.ended_at IS NOT NULL THEN
    RAISE EXCEPTION 'ended impersonation sessions cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.actor_member_id IS DISTINCT FROM OLD.actor_member_id
     OR NEW.target_member_id IS DISTINCT FROM OLD.target_member_id
     OR NEW.user_session_id IS DISTINCT FROM OLD.user_session_id
     OR NEW.started_at IS DISTINCT FROM OLD.started_at
     OR NEW.expires_at IS DISTINCT FROM OLD.expires_at THEN
    RAISE EXCEPTION 'impersonation sessions can only be ended' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER impersonation_sessions_guard BEFORE UPDATE ON impersonation_sessions
  FOR EACH ROW EXECUTE FUNCTION buildora_impersonation_session_guard();

-- 5. Privileges for the application role: start (INSERT), read, end (UPDATE). Never delete.
GRANT SELECT, INSERT, UPDATE ON impersonation_sessions TO buildora_app;
REVOKE DELETE, TRUNCATE ON impersonation_sessions FROM buildora_app;
