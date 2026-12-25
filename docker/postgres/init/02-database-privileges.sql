-- Per-database privileges. Included by 01-roles-and-databases.sql after
-- `\connect :dbname`; do not run on its own.

-- Only the three Buildora roles may connect.
REVOKE ALL ON DATABASE :"dbname" FROM PUBLIC;
GRANT CONNECT, TEMPORARY ON DATABASE :"dbname" TO buildora_app, buildora_system;

-- The owner role owns the public schema; nobody else can create objects in it.
ALTER SCHEMA public OWNER TO buildora_owner;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO buildora_app, buildora_system;

-- Tables created by migrations (as buildora_owner) are automatically usable by the
-- app role for DML only. Finance/audit tables revoke DELETE in their own migrations.
ALTER DEFAULT PRIVILEGES FOR ROLE buildora_owner IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO buildora_app;
ALTER DEFAULT PRIVILEGES FOR ROLE buildora_owner IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO buildora_app;
-- buildora_system receives explicit per-table grants in migrations (least privilege).

-- Extensions used by the schema (created here because it needs elevated rights).
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
