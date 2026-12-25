# Database Indexing Strategy

Status: **Proposed (Phase 0).** Target: PostgreSQL 16+ (needed for `NULLS NOT DISTINCT`).

## 1. Rules

1. **`organization_id` leads every tenant index.** Almost every query filters by org first;
   RLS adds that predicate too. `(organization_id, …)` serves both.
2. Every tenant table has `UNIQUE (organization_id, id)`. It backs the composite FKs and also
   serves "get by id" lookups.
3. **Every foreign key column gets an index** (Postgres does not create them automatically).
   Composite FKs get `(organization_id, fk_id)`.
4. List screens use **keyset-friendly** indexes matching their default sort:
   `(organization_id, project_id, created_at DESC, id DESC)`.
5. Business uniqueness is **per organization**, and partial when soft-deleted:
   `UNIQUE (organization_id, code) WHERE archived_at IS NULL`.
6. Status-filtered hot paths use **partial indexes** (e.g. only open follow-ups).
7. No index is added without a query that needs it. Each is reviewed with `EXPLAIN (ANALYZE, BUFFERS)`
   on realistic data volumes (seed script with 1,000 orgs, one large org of 50k units / 500k leads).
8. Text search: `pg_trgm` GIN indexes on name/phone/email search columns, always combined
   with an org filter.

## 2. Key indexes (initial)

| Table | Index | Serves |
| --- | --- | --- |
| organization_members | `UNIQUE (organization_id, user_id)`; `(user_id) WHERE status='ACTIVE'` | Membership check per request; "my organizations" |
| member_roles | `(organization_id, member_id)`; `(organization_id, project_id)` | Permission resolution |
| projects | `UNIQUE (organization_id, code) WHERE archived_at IS NULL`; `(organization_id, status)` | Project list, switcher |
| property_units | `UNIQUE (organization_id, project_id, building_id, unit_number) NULLS NOT DISTINCT`; `(organization_id, project_id, availability_status)`; `(organization_id, project_id, property_type_id)` | Inventory grid, availability counts |
| bookings | **partial unique** `(organization_id, property_unit_id) WHERE status IN (live statuses)`; `(organization_id, project_id, status, created_at DESC)`; `(organization_id, customer_id)`; `(hold_expires_at) WHERE status='ON_HOLD'` | Double-booking guard, lists, sweeper |
| leads | `(organization_id, assigned_member_id, status, created_at DESC)`; `(organization_id, phone_normalized)`; `(organization_id, email)`; trigram on `name` | My leads, duplicate detection, search |
| follow_ups | `(organization_id, assigned_member_id, due_at) WHERE completed_at IS NULL` | "Due today" |
| booking_payment_schedule | `(organization_id, booking_id)`; `(organization_id, status, due_date) WHERE status IN ('PENDING','DEMANDED','PARTIALLY_PAID')` | Overdue dashboard |
| payments | `UNIQUE (organization_id, idempotency_key)`; `(organization_id, customer_id, received_at DESC)` | Idempotency, customer ledger |
| payment_allocations | `(organization_id, payment_id)`; `(organization_id, invoice_id)`; `(organization_id, schedule_id)` | Outstanding calculation |
| journal_entry_lines | `(organization_id, account_id, entry_date)`; `(organization_id, customer_id)`; `(organization_id, vendor_id)`; `(organization_id, project_id)` | Ledger, sub-ledgers, project P&L |
| stock_transactions | `(organization_id, warehouse_id, item_id, created_at)` | Stock ledger |
| stock_balances | `PK (organization_id, warehouse_id, item_id)` | Current stock |
| audit_logs | `(organization_id, entity_type, entity_id, created_at DESC)`; `(organization_id, actor_member_id, created_at DESC)` | Record history, user activity |
| notifications | `(organization_id, recipient_member_id, created_at DESC) WHERE read_at IS NULL` | Bell icon |
| refresh_tokens | `UNIQUE (token_hash)`; `(family_id)` | Rotation, reuse revocation |

## 3. Pagination

- Default: **keyset (cursor) pagination** for large/infinite lists (leads, audit logs,
  transactions): cursor = `(created_at, id)`.
- Offset pagination allowed for small admin lists and numbered pages, with a hard cap
  (`pageSize ≤ 100`; offset ≤ 10,000).
- Counts: exact counts only on filtered small sets; otherwise an "about N" estimate or a
  cached count.

## 4. Growth plan (not built now)

| Table | Trigger | Action |
| --- | --- | --- |
| audit_logs, security_events | > ~50M rows | Range partition by month (`created_at`); detach and archive old partitions to S3 |
| stock_transactions, journal_entry_lines | > ~100M rows | Partition by month; keep indexes local |
| notifications | Continuous | Retention purge job (e.g. 180 days read) |
| Read-heavy reports | Primary CPU pressure | Read replica for report jobs only; never for read-after-write flows |

Monitoring: `pg_stat_statements` top queries, unused-index report quarterly, bloat checks.
