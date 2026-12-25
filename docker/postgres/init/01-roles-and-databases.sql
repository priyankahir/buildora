-- Buildora: database roles and databases (docs/TENANT_ISOLATION.md §4.2).
--
-- Run as a PostgreSQL superuser with psql, passing passwords as variables:
--   psql -U postgres -v owner_password=... -v app_password=... -v system_password=... -f 01-roles-and-databases.sql
-- Idempotent: safe to run again. Used by scripts/setup-local-db.ps1 (native Windows)
-- and by docker/postgres/init/00-init.sh (Docker).

\set ON_ERROR_STOP on

-- 1. Roles --------------------------------------------------------------------
-- buildora_owner : owns the schema; used ONLY by migrations (Prisma CLI).
-- buildora_app   : used by the API and workers. Never superuser, never BYPASSRLS,
--                  never owns tables — so Row-Level Security always applies to it.
-- buildora_system: narrow cross-tenant role (scheduler fan-out, outbox relay, login
--                  membership lookups). Table grants are added by later migrations.

SELECT format('CREATE ROLE buildora_owner LOGIN PASSWORD %L', :'owner_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'buildora_owner') \gexec
SELECT format('CREATE ROLE buildora_app LOGIN PASSWORD %L', :'app_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'buildora_app') \gexec
SELECT format('CREATE ROLE buildora_system LOGIN PASSWORD %L', :'system_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'buildora_system') \gexec

-- Re-assert attributes and passwords on every run (keeps .env and DB in sync).
SELECT format('ALTER ROLE buildora_owner  NOSUPERUSER NOBYPASSRLS CREATEDB   NOCREATEROLE PASSWORD %L', :'owner_password') \gexec
SELECT format('ALTER ROLE buildora_app    NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD %L', :'app_password') \gexec
SELECT format('ALTER ROLE buildora_system NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD %L', :'system_password') \gexec
-- CREATEDB on the owner lets `prisma migrate dev` create its temporary shadow database.

-- 2. Databases ----------------------------------------------------------------
SELECT 'CREATE DATABASE buildora_dev OWNER buildora_owner ENCODING ''UTF8'''
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'buildora_dev') \gexec
SELECT 'CREATE DATABASE buildora_test OWNER buildora_owner ENCODING ''UTF8'''
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'buildora_test') \gexec

-- 3. Per-database privileges ----------------------------------------------------
\set dbname buildora_dev
\connect :dbname
\ir 02-database-privileges.sql

\set dbname buildora_test
\connect :dbname
\ir 02-database-privileges.sql
