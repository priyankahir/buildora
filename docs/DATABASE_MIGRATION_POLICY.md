# Database Migration Policy

Status: **Proposed (Phase 0).**

## 1. Tools

- **Prisma Migrate** generates and applies migrations from `backend/prisma/schema.prisma`.
- Features Prisma's schema language can't express are **added to the generated migration SQL
  by hand**, in the same migration folder: RLS policies, partial and expression indexes,
  CHECK constraints, triggers, role grants. Each such block gets a comment explaining why.
- A helper SQL function / migration template applies the standard RLS policy to a new tenant
  table, so policies are never written from scratch each time.

## 2. Rules

1. **Never edit an applied migration.** Fix forward with a new migration.
2. **Never run `prisma migrate reset`, `db push`, `DROP`, or destructive migrations** against any
   shared or production database without explicit product-owner approval. Local dev DBs may be
   reset by the developer.
3. Migrations run with the `buildora_owner` role in CI/CD, never from the running app.
4. Every migration PR states: tables affected, data-loss risk (none / possible), lock impact,
   rollback approach, and whether a backfill is needed.
5. **Expand → migrate → contract** for any breaking change:
   - Expand: add new nullable column/table; deploy code writing both.
   - Migrate: backfill in batches (background job, per org, resumable).
   - Contract: make NOT NULL / drop the old column in a *later* release.
6. Lock-safe operations on large tables:
   - `CREATE INDEX CONCURRENTLY` (in its own non-transactional migration).
   - Add constraints `NOT VALID`, then `VALIDATE CONSTRAINT` separately.
   - No `ALTER COLUMN TYPE` on big tables; add a new column instead.
   - Set `lock_timeout` (e.g. 5 s) in migration sessions so a blocked migration fails fast
     instead of stalling traffic.
7. Seeds: **reference data** (permissions catalogue, system role templates, default chart of
   accounts template, subscription plans) is idempotent, versioned and safe to run in any
   environment. **Demo data** seeds run only in local/dev and refuse to run when
   `NODE_ENV=production`.
8. **Hand-written indexes are invisible to Prisma.** Partial and expression indexes created in
   migration SQL — `bookings_one_live_per_unit` (the double-booking guard) and
   `payment_plans_name_unique` (`lower(name)`) — are not in `schema.prisma`, so a generated
   `prisma migrate diff` may propose dropping them. Never accept such a DROP: remove it from the
   generated SQL. A database test checks that the guard index exists.
9. **Hand-written triggers and functions are invisible to Prisma too.** The ledger's integrity
   rules live in migration `20261228090000_finance_ledger_payments`: `journal_entries_guard`,
   `journal_entry_lines_guard` (posted entries immutable) and the deferred constraint trigger
   `journal_entries_balanced` (balanced at COMMIT), with their `buildora_journal_*` functions. Never
   drop, disable or `CREATE OR REPLACE` them with weaker logic; any change needs its own reviewed
   migration and tests proving posted entries still cannot change.
   The same applies to `impersonation_sessions_one_open_per_actor` (partial unique index) and the
   `buildora_impersonation_session_guard` trigger from `20261230180000_impersonation_sessions`.

## 3. CI checks (from Phase 1/2)

- Apply all migrations to an empty Postgres, then `prisma migrate diff` against the schema:
  there must be no drift.
- Catalogue check: every table with `organization_id` has RLS enabled + forced + a policy, and
  every composite FK target has `UNIQUE (organization_id, id)`.
- Every FK column has an index.
- The app role has no `BYPASSRLS` and no `SUPERUSER`.

## 4. Rollback

- Prisma has no automatic down-migrations. Rollback = a reviewed forward migration that restores
  the previous shape, plus restoring from backup for data loss scenarios.
- Production: point-in-time recovery enabled (RDS), backups verified by a monthly restore test (Phase 10).
- Destructive steps (drops) happen only in the contract phase, after the code no longer uses the
  column and a backup is confirmed.
