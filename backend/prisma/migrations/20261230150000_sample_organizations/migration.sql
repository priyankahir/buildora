-- Phase 6.6: "Try with sample data".
-- A sample organization is an ordinary organization whose data was generated for
-- exploring the product. The flag only drives the UI (a "Sample data" banner) and the
-- one-per-user rule; RLS, permissions and the no-delete rules apply to it as to any other.
-- Additive and safe on a live database: existing rows get false.
ALTER TABLE "organizations" ADD COLUMN "is_sample" BOOLEAN NOT NULL DEFAULT false;
