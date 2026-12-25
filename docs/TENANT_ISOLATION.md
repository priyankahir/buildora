# Tenant Isolation

Status: **Proposed (Phase 0).** This is the most security-critical design in Buildora.

**Plain-language summary:** every builder company ("organization") shares the same database,
but every row of business data is stamped with the organization it belongs to. Four
independent locks keep companies apart. A bug has to break all four before data can leak.

---

## 1. Tenancy model

| Choice | Decision |
| --- | --- |
| Database layout | One PostgreSQL database, one schema, shared tables |
| Tenant key | `organization_id UUID NOT NULL` on every tenant-owned table |
| Tenant resolution | Authenticated user + **verified active membership** of the requested organization |
| Custom domains / subdomains for tenant resolution | **Not used** (excluded from scope) |
| Dedicated DB per tenant | Not by default; a resolver hook behind `withTenant` keeps the option open |

### 1.1 Table classes

| Class | Examples | `organization_id` | RLS |
| --- | --- | --- | --- |
| **Global identity** | `users`, `user_sessions`, `refresh_tokens`, `password_reset_tokens`, `email_verification_tokens`, `user_mfa_factors` | No | No (accessed only by the auth module; never returned to other tenants' members except as public profile via membership) |
| **Platform** | `platform_users`, `subscription_plans`, `permissions` (catalogue), `organizations` | No (org *is* the tenant) | `organizations`: special policy (§4.3) |
| **Tenant-owned** | everything else: members, roles, projects, units, leads, bookings, payments… | **Yes** | **Yes** — standard policy |
| **Tenant-owned, user-visible across orgs** | `organization_members`, `organization_invitations` | Yes | Special policy: own rows visible to that user in any org (§4.3) |

## 2. Users and organizations

```mermaid
erDiagram
  users ||--o{ organization_members : "has memberships"
  organizations ||--o{ organization_members : "has members"
  organization_members ||--o{ member_roles : "is granted"
  roles ||--o{ member_roles : ""
  projects ||--o{ member_roles : "optional project scope"
```

- A **user** is a global identity (one email, one password, one MFA setup).
- An **organization_member** joins a user to an organization with a status:
  `INVITED → ACTIVE → SUSPENDED → REMOVED`. Only `ACTIVE` grants access.
- One user can belong to many organizations, with different roles in each.
- Roles are granted to the **membership**, not the user. A role grant can be org-wide or
  limited to one project (`member_roles.project_id`).
- Every organization must always have at least one ACTIVE member holding the
  **Organization Owner** role. The service layer enforces this, guarded by a row lock on
  the organization during role changes.

## 3. Establishing the active organization

### 3.1 Flow

1. User logs in → session + cookies issued. The token carries **no organization**.
2. Frontend calls `GET /api/v1/me/organizations`, which returns only ACTIVE memberships.
3. User picks one (or the last-used org is pre-selected from `users.last_organization_id`).
   The frontend navigates to `/o/{slug}/dashboard`.
4. Every tenant API call sends `X-Organization-Id: <uuid>`.
5. `resolveOrganization` middleware:
   - Rejects a missing or malformed header on tenant routes (400).
   - Loads the membership for `(userId, organizationId)` with status ACTIVE, and checks the
     organization itself is ACTIVE (not suspended or closed). This is served from Redis key
     `authz:{userId}:{orgId}:v{version}`, with fallback to the DB.
   - Not a member → **404** `ORGANIZATION_NOT_FOUND` (does not reveal that the org exists),
     plus a `security_events` record.
   - On success, builds `ctx.organizationId`, `ctx.memberId`, `ctx.permissions`, `ctx.projectScopes`.
6. Services run all DB work through `withTenant(ctx, fn)` (§4.1).

**Switching organizations** is just choosing a different verified membership. Nothing in the
session changes, so there is nothing to forge. `POST /me/last-organization` only remembers the
preference.

### 3.2 Cache invalidation

`organization_members.authz_version` (integer) increments on any change to status, roles or
project scopes. The cache key includes the version, so the next request misses the cache and
reloads. Changes are visible on the very next request. Removing a member also revokes nothing
else: their sessions stay valid for *other* organizations, but this org's access ends
immediately.

## 4. Database enforcement

### 4.1 `withTenant` — transaction-scoped context

```ts
// database/tenant.ts (design sketch)
export async function withTenant<T>(ctx: TenantCtx, fn: (tx: TenantTx) => Promise<T>,
                                    opts?: { isolation?: 'ReadCommitted' | 'Serializable' }) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.org_id', ${ctx.organizationId}, true),
                                set_config('app.user_id', ${ctx.userId}, true)`;
    return fn(tx as TenantTx);
  }, { isolationLevel: opts?.isolation, timeout: 10_000 });
}
```

- `set_config(..., true)` = **SET LOCAL**: the value lives only until the transaction ends
  (COMMIT or ROLLBACK). When the connection goes back to the pool, the context is gone. It
  cannot leak to the next request, and it is safe with PgBouncer in transaction mode.
- Values are passed as bind parameters (no string concatenation).
- `TenantTx` is a branded type. Repositories accept only `TenantTx`, so the type checker
  rejects calling a repository with the bare Prisma client.
- An ESLint rule forbids importing the raw Prisma client outside `database/` and the auth module.

### 4.2 Database roles

| Role | Used by | Privileges |
| --- | --- | --- |
| `buildora_owner` | Migrations only (CI/CD) | Owns schema and tables. Never used by the running app |
| `buildora_app` | API and workers | `SELECT/INSERT/UPDATE/DELETE` on tables (DELETE revoked on financial/audit tables); **NOSUPERUSER, NOBYPASSRLS**, not table owner |
| `buildora_system` | Scheduler fan-out, outbox relay, auth lookups that span orgs | `SELECT` on `organizations(id,status)`, `organization_members` (for login org listing), identity tables; `SELECT/UPDATE` on `outbox_events` (relay moves each event to its own per-org BullMQ job); no access to business tables |

All tenant tables use `ENABLE` **and** `FORCE ROW LEVEL SECURITY`, so policies apply even
to the owner.

### 4.3 Policies

Standard tenant table (generated by a migration helper for every tenant table):

```sql
ALTER TABLE projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE projects FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON projects
  USING      (organization_id = NULLIF(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.org_id', true), '')::uuid);
```

- **Missing context** → `current_setting` returns NULL/'' → `NULLIF` → NULL → comparison is
  NULL → **zero rows visible, all writes rejected**. It fails closed and never errors open.
- **WITH CHECK** blocks inserting or updating a row into another org, even if the code sets the
  wrong `organization_id`.

`organization_members` (a user must see their own memberships across orgs to pick one):

```sql
CREATE POLICY member_access ON organization_members
  USING (organization_id = NULLIF(current_setting('app.org_id', true), '')::uuid
         OR user_id      = NULLIF(current_setting('app.user_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.org_id', true), '')::uuid);
```

`organizations`: readable when `id = app.org_id`, or when the current user has a membership
row (subquery on `organization_members` with `user_id = app.user_id`). Writes are only allowed
when `id = app.org_id`. Organization creation is done by the onboarding service, which sets
`app.org_id` to the new id inside the creating transaction.

### 4.4 Composite foreign keys — no cross-tenant links

Every tenant table has `UNIQUE (organization_id, id)`. Child tables reference parents with both
columns:

```sql
ALTER TABLE bookings
  ADD CONSTRAINT bookings_unit_fk
  FOREIGN KEY (organization_id, property_unit_id)
  REFERENCES property_units (organization_id, id) ON DELETE RESTRICT;
```

This makes it **physically impossible** for a booking in Org A to point at a unit in Org B, even
if both a bug and an RLS gap existed. Prisma models it with
`@@unique([organizationId, id])` and `@relation(fields: [organizationId, propertyUnitId], references: [organizationId, id])`.
Composite FKs use `ON DELETE RESTRICT` or `CASCADE`, never `SET NULL`, which would null the
shared `organization_id`.

### 4.5 Application scoping (still required)

RLS is the safety net, not the primary mechanism. Repositories still filter explicitly:
`where: { organizationId: ctx.organizationId, id }`. This keeps query plans index-friendly and
makes intent obvious in code review. **Lookups by id always include the org** (`findFirst`
with both fields, never `findUnique({ id })` alone).

## 5. Isolation in every other layer

| Layer | Rule |
| --- | --- |
| API routes | Tenant routes mount under a router that always applies `authenticate → resolveOrganization` |
| Services | Receive `ctx`; never accept `organizationId` from input DTOs |
| Validation | Yup body schemas **strip** `organizationId`, `createdBy` and similar server-owned fields (`stripUnknown` plus explicit omission) |
| Background jobs | Payload carries `organizationId`; validated at enqueue and at process time; processor uses `withTenant`; one org per job |
| Redis | Key builder `orgKey(orgId, ...parts)` is the only allowed way to build tenant keys |
| S3 | Keys prefixed `org/{orgId}/`; download authorization re-loads the `documents` row through `withTenant`. The object key is never trusted from the client |
| Reports / exports | Generated in a tenant job; output stored under the org prefix; download link bound to org + requesting user |
| Search | Postgres full-text / trigram within tenant tables (RLS applies). Any future external search index must have `organization_id` as a mandatory filter |
| Notifications | Rows carry `organization_id` + recipient `member_id`; delivery re-checks membership |
| WebSockets (future) | Authenticate on connect; join rooms `org:{orgId}:...` only after the membership check; re-check on each subscription |
| Logs | Include `organizationId` for tracing; never log other tenants' payloads in shared error messages |
| Unique constraints | Business uniqueness is per org: `UNIQUE (organization_id, code)`, never global (prevents cross-tenant enumeration via "already taken" errors) |

## 6. What could still go wrong, and the control for each

| Failure | Control |
| --- | --- |
| Developer forgets the org filter | RLS returns only the current org's rows; code review checklist; integration tests |
| Code uses raw Prisma client outside `withTenant` | Branded `TenantTx` type + ESLint import rule; RLS returns zero rows (fail closed) |
| Attacker sends another org's id in the header | Membership check → 404 + security event |
| Attacker sends another org's resource id | RLS + scoped query → 404 |
| Attacker puts another org's id in a body FK (e.g. `customerId`) | Composite FK rejects it; service also loads the referenced row via tenant scope |
| Stale cache after member removal | Versioned authz cache key |
| Job processes wrong tenant | Payload validation + `withTenant` per job + fan-out pattern |
| App connects with a privileged role | Boot-time check: `SELECT rolbypassrls, rolsuper FROM pg_roles WHERE rolname = current_user` must be false/false, or the app refuses to start |

## 7. Proof: required isolation tests (Phase 2 exit criteria)

Tests run against real PostgreSQL (Testcontainers) with **at least two organizations** seeded:

1. Org A user lists projects → only Org A rows.
2. Org A user fetches an Org B project by id → 404.
3. Org A user sends `X-Organization-Id: OrgB` → 404 + security event.
4. Query run through the app role **without** tenant context → zero rows; insert → error.
5. Query with an invalid/random org UUID in context → zero rows.
6. Insert a row with `organization_id = OrgB` while context = OrgA → rejected by WITH CHECK.
7. Create a booking referencing an Org B unit while in Org A → FK violation.
8. Transaction rolled back → next transaction on the same connection has no tenant context.
9. 200 concurrent requests alternating Org A / Org B over a pool of 5 connections → zero
   cross-contamination.
10. Background job with Org A payload cannot read Org B data; job with missing org is rejected.
11. Suspended membership → access denied on next request (cache invalidation).
12. App DB role has NOSUPERUSER and NOBYPASSRLS (asserted in a test).
13. Every table with an `organization_id` column has RLS enabled + forced + a policy. A
    catalogue query in CI fails the build otherwise.

RLS is considered working **only** when these tests pass, not because policies exist.
