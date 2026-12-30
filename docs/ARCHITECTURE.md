# Buildora Architecture

Status: **Proposed (Phase 0) — awaiting product-owner approval.** Decisions marked
**[D-n]** are listed in §14 and need explicit approval.

---

## 1. Goals that drive the design

In priority order (from the brief): security and tenant isolation → data integrity
(especially money and bookings) → maintainability → scalability → user experience → speed of
delivery.

Design stance: **a modular monolith**. That means one backend deployable split into strongly
separated modules, one PostgreSQL database and background workers. Thousands of tenants
on a shared schema is well within what PostgreSQL handles. Microservices would add network
failure modes, distributed transactions and DevOps cost for no benefit at this stage. Module
boundaries are drawn so a module *could* be extracted later.

## 2. System overview

```mermaid
flowchart LR
  B[Browser] -->|HTTPS app.buildora.com| RP[Reverse proxy / ALB]
  RP -->|/*| FE[Next.js app<br/>SSR + RSC]
  RP -->|/api/*| API[Express API<br/>modular monolith]
  FE -->|server-side fetch, forwards cookies| API
  API --> PG[(PostgreSQL<br/>RLS enabled)]
  API --> R[(Redis<br/>cache · rate limit · queues)]
  API -->|presigned URLs| S3[(S3 private bucket)]
  W[BullMQ workers] --> PG
  W --> R
  W --> S3
  W --> MAIL[Email provider]
  API -->|enqueue| R
```

**One public origin** (`app.buildora.com`): the proxy routes `/api/*` to Express and
everything else to Next.js **[D-1]**. Same-origin means:
- Auth cookies can be host-only (`__Host-` prefix), `SameSite=Lax`, never readable by JS.
- No CORS surface in production (CORS allow-list only for local development).
- CSRF is handled with one consistent mechanism (§8).

## 3. Repository layout (monorepo, Yarn workspaces)

```text
buildora/
├── frontend/            Next.js App Router app
├── backend/             Express API + BullMQ workers (same codebase, two entry points)
├── packages/shared/     [D-2] permission keys, enums, shared Yup schemas, API types
├── docs/
├── docker/              compose files, Postgres init (roles), local services
├── CLAUDE.md  README.md  package.json  .gitignore  .editorconfig
```

**[D-2]** `packages/shared` is an addition to the brief's layout. It stops the frontend and
backend drifting apart on validation rules, permission names and status enums. The same
Yup schema then validates a form in the browser and the request on the server. The server
**always** re-validates; the shared schema only removes duplication.

Yarn: Yarn 4 (Berry) with `nodeLinker: node-modules`. Plug'n'Play has known friction with
Prisma's generated client and Next.js tooling.

Implemented versions (Phase 1): Node 24.8, Next.js 16.5, React 19.3, Express 5.3, Prisma 7.10
(driver adapter `@prisma/adapter-pg`), TypeScript 6.0 (strict), ESLint 9, Vitest 5,
Tailwind CSS 4. Version constraints are recorded in `CLAUDE.md`.

The shared package is compiled with `tsc` to `packages/shared/dist`; root scripts build it
before the other workspaces use it.

## 4. Backend architecture

### 4.1 Layout

```text
backend/src/
├── app.ts                 Express app assembly (middleware order is security-relevant, §4.3)
├── server.ts              HTTP entry point
├── worker.ts              BullMQ worker entry point
├── config/                env loading + Yup validation of env at boot (fail fast)
├── database/
│   ├── prisma.ts          Prisma clients (app role; separate system client — see TENANT_ISOLATION)
│   ├── tenant.ts          withTenant(ctx, fn): transaction + SET LOCAL tenant context
│   └── sql/               raw SQL migrations (RLS policies, partial indexes, triggers)
├── modules/<module>/
│   ├── <module>.routes.ts       endpoints + middleware chain (auth, permission)
│   ├── <module>.controller.ts   HTTP in/out only: parse, call service, shape response
│   ├── <module>.service.ts      business rules, workflows, transactions
│   ├── <module>.repository.ts   Prisma queries; receives the tenant-bound tx client
│   ├── <module>.validation.ts   Yup schemas for params/query/body
│   ├── <module>.types.ts
│   ├── <module>.events.ts       (optional) domain events it publishes
│   └── __tests__/
├── middlewares/           authenticate, resolveOrganization, requirePermission, validate,
│                          rateLimit, csrf, requestContext, errorHandler
├── shared/                errors (AppError hierarchy), pagination, money helpers, audit,
│                          idempotency, document-number sequences, logger, events bus
├── jobs/                  queue definitions, job payload schemas, processors
└── types/
```

Rules:
- Controllers never touch Prisma. Services never touch `req`/`res`.
- Repositories never open their own transaction or set tenant context. They receive the
  `tx` client from `withTenant`, so a repository *cannot* run outside tenant context.
- Modules talk to each other through the other module's **service interface**, never its
  repository or tables. Cross-module side effects that need not be synchronous, like
  notifications, search indexing and dashboard cache invalidation, go through an in-process
  event bus and then a BullMQ job.
- No circular module imports, enforced with an ESLint import-boundary rule.

### 4.2 Request lifecycle

```mermaid
sequenceDiagram
  participant C as Client
  participant M as Middleware chain
  participant S as Service
  participant DB as PostgreSQL
  C->>M: GET /api/v1/projects (cookie, X-Organization-Id)
  M->>M: requestContext (requestId, logger)
  M->>M: authenticate (verify access JWT from cookie, session not revoked)
  M->>M: resolveOrganization (membership ACTIVE? load perms — Redis cache)
  M->>M: requirePermission('project.view')
  M->>M: validate (Yup: query)
  M->>S: controller → service(ctx, input)
  S->>DB: BEGIN; SET LOCAL app.org_id, app.user_id; queries...; COMMIT
  S-->>C: { data, meta }
```

### 4.3 Middleware order (security-relevant)

`helmet → requestContext → body limits (JSON 1 MB) → cookie parser → rateLimit (global) →
csrf (unsafe methods) → routes[ authenticate → resolveOrganization → requirePermission →
validate → controller ] → notFound → errorHandler`

### 4.4 The request context object

Every service function's first argument is a typed, immutable context:

```ts
interface RequestContext {
  requestId: string;
  userId: string;
  sessionId: string;
  organizationId: string;      // verified membership — never raw client input
  memberId: string;            // organization_members.id
  permissions: PermissionSet;  // org-wide grants
  projectScopes: ProjectScopeMap; // project-scoped grants (see ROLE_PERMISSION_MATRIX)
  ip: string; userAgent: string;
}
```

Background jobs build the same context from a validated job payload (§10).

### 4.5 Errors and responses

A single `AppError` hierarchy (`ValidationError` 422, `AuthenticationError` 401,
`ForbiddenError` 403, `NotFoundError` 404, `ConflictError` 409, `RateLimitError` 429,
`BusinessRuleError` 422). The central error handler maps known Prisma errors (unique
violation → 409, FK violation → 409/422) and hides internals in production. Response format:
`API_DOCUMENTATION.md`.

**Cross-tenant access returns 404, not 403**, so attackers can't use the response to learn
that a record exists.

## 5. Frontend architecture

```text
frontend/src/
├── app/
│   ├── (auth)/login, register, forgot-password, reset-password, verify-email, invite/[token]
│   ├── (workspace)/o/[orgSlug]/        ← all tenant screens live under the org slug [D-3]
│   │   ├── layout.tsx                 app shell: sidebar, header, org/project switchers
│   │   ├── dashboard/  projects/  properties/  crm/  bookings/  customers/
│   │   ├── finance/  construction/  inventory/  procurement/  vendors/  hr/
│   │   ├── legal/  documents/  reports/  tasks/  notifications/  settings/
│   └── select-organization/
├── components/ui (shadcn) · layout · shared (DataTable, PageHeader, StatusBadge…)
├── features/<module>/  api.ts (query/mutation hooks) · components/ · schemas.ts · types.ts
├── lib/  api-client.ts (fetch wrapper: credentials, CSRF header, X-Organization-Id, error mapping)
├── stores/ (Zustand: UI state only — sidebar, active project filter, table prefs)
├── hooks/  services/  types/  styles/
```

- **Server Components by default.** Pages fetch initial data server-side by forwarding the
  user's cookies to the API. Client Components only for interactive tables, forms, dialogs
  and charts.
- **TanStack Query** owns all server state. Query keys always start with the organization id
  (`['org', orgId, 'projects', filters]`), so switching organizations can never show cached
  data from the previous one. On switch, the whole query cache is cleared. Writes use
  `useApiMutation` (`frontend/src/lib/query.ts`); see `DESIGN_SYSTEM.md` §"Data fetching".
- **Zustand** holds UI-only state. It never holds tokens, permissions-as-authority or
  business data.
- Permission-aware UI (`<Can permission="booking.confirm">`) uses the permission list returned
  by `GET /me/organizations/:id/context`. It is **cosmetic**; the API enforces.
- Next.js request proxy/middleware only checks that a session cookie *exists* and redirects
  to login. It is not an authorization layer.

**[D-3]** Organization in the URL (`/o/acme-builders/projects`) lets users keep two
organizations open in two tabs, and makes links shareable and unambiguous. The slug maps to
an organization id client-side. The API receives the id in `X-Organization-Id` and verifies
membership on every request.

## 6. Data architecture (summary)

PostgreSQL is the single source of truth. Full details are in `DATABASE_SCHEMA.md`.

- UUID primary keys (UUIDv7 generated in the app, so they sort by time and give better index
  locality; DB default `gen_random_uuid()` as a fallback).
- `organization_id` on every tenant-owned table; composite foreign keys
  `(organization_id, x_id) → (organization_id, id)` make cross-tenant references
  **impossible at the database level**.
- Money `NUMERIC(18,2)`, quantities `NUMERIC(18,3)`, areas `NUMERIC(12,3)`, rates `NUMERIC(9,4)`.
- `TIMESTAMPTZ` everywhere; stored in UTC; displayed in the org's time zone.
- Row-Level Security on all tenant tables (defence in depth) **[D-4]**.
- Raw-SQL migrations for what Prisma's schema can't express: RLS policies, partial unique
  indexes, CHECK constraints, immutability triggers.

## 7. Multi-tenancy (summary)

Shared database, shared schema, row-level isolation by `organization_id`, enforced in four
independent layers. Full design: `TENANT_ISOLATION.md`.

1. **Membership verification** — the active organization comes only from a verified membership.
2. **Application scoping** — every repository runs inside `withTenant`; queries filter by org.
3. **Postgres RLS** — even a buggy query returns zero rows from other orgs.
4. **Composite foreign keys** — the database refuses to link records across orgs.

Future enterprise option: a tenant → database-connection resolver sits behind `withTenant`,
so one very large tenant could later move to a dedicated database without changing module
code. It is designed for but **not built**.

## 8. Authentication and session architecture (summary)

Full design: `SECURITY.md`.

- Argon2id password hashing. Email verification is required before creating an organization.
- **Access token**: JWT, 10-minute lifetime, in an `HttpOnly; Secure; SameSite=Lax` cookie
  `__Host-bld_at`. Claims: `sub` (user), `sid` (session), `iat/exp`. **No roles or org in the
  token**, so permission changes apply immediately.
- **Refresh token**: random 256-bit opaque value, stored **hashed** in `refresh_tokens`, cookie
  `__Host-bld_rt` (`__Host-` requires `Path=/`; the server accepts it only on
  `/api/v1/auth/refresh`). Rotated on every use. **Reuse detection**:
  presenting an already-rotated token revokes the whole token family and session.
- Sessions in `user_sessions` (device, IP, last seen). Users and admins can revoke them;
  revocation is checked through a Redis denylist keyed by `sid` until the access token expires.
- CSRF: double-submit token (`bld_csrf` readable cookie + `X-CSRF-Token` header) and
  Origin/Referer check on all unsafe methods.
- MFA (TOTP) designed into the schema (`user_mfa_factors`); delivered in Phase 4/5 as optional.

## 9. Authorization (summary)

Backend-enforced RBAC with roles per organization, a code-defined permission catalogue, and
optional project scoping. Full matrix: `ROLE_PERMISSION_MATRIX.md`. Six checks for every
sensitive operation (brief §6.2): authenticated → active member → permission → project
access → resource belongs to org (RLS + scoped query) → state allows the action (service
state machine).

## 10. Background jobs and cache

- **BullMQ** queues: `email`, `notifications`, `reservations` (expiry), `reports` (exports),
  `files` (malware scan, thumbnails), `maintenance`.
- Every tenant job payload is `{ organizationId, actorUserId | 'system', ...}`, validated with
  Yup when enqueued **and** when processed. The processor re-checks the organization is ACTIVE
  and runs inside `withTenant`.
- Cross-tenant scheduled work (e.g. "expire all stale holds") uses a **fan-out** pattern. A
  scheduler using a narrowly privileged system role lists active organization ids, then
  enqueues one tenant job per organization. No job processes two tenants at once.
- **Redis keys are always namespaced**: `org:{orgId}:dash:summary:v{n}`,
  `authz:{userId}:{orgId}:v{membershipVersion}`, `rl:login:{ip}`. A key helper makes it
  impossible to build a tenant cache key without an org id.
- Cache only derived, read-heavy data (dashboard aggregates, permission sets). Never cache
  financial balances as authoritative values.

## 11. File storage

Private S3 bucket (Block Public Access on, SSE-KMS encryption). Object keys
`org/{orgId}/{module}/{entityId}/{uuid}`. Uploads go directly to S3 with a presigned POST
restricted by content type and size. The file is quarantined (`scan_status = PENDING`) until
the malware scan passes **[D-6]**. Downloads use 5-minute presigned GET URLs, issued only after
permission and ownership checks. Full design: `SECURITY.md` §6.

## 12. Observability

- Structured JSON logs (pino) with `requestId`, `organizationId`, `userId`; redaction list for
  passwords, tokens, cookies, Aadhaar/PAN-like fields.
- `audit_logs` (business actions, immutable) is separate from `security_events` (logins,
  failed logins, token reuse, permission denials).
- Health endpoints: `/health/live`, `/health/ready` (DB + Redis).
- Phase 10: metrics, tracing (OpenTelemetry), slow-query logging (`pg_stat_statements`), alerting.

## 13. Libraries planned (to be justified again at install time)

| Area | Library | Why |
| --- | --- | --- |
| Security headers | helmet | Standard secure headers |
| Rate limiting | express-rate-limit + rate-limit-redis | Shared counters across API instances |
| Passwords | argon2 | Argon2id (brief requirement) |
| JWT | jsonwebtoken (or jose) | Access token signing |
| Logging | pino, pino-http | Fast structured logs with redaction |
| Queue | bullmq | Brief requirement |
| S3 | @aws-sdk/client-s3, @aws-sdk/s3-presigned-post, @aws-sdk/s3-request-presigner | Presigned uploads/downloads |
| Email | nodemailer (SES transport) or @aws-sdk/client-sesv2 | Transactional email |
| PDF | pdfmake (with embedded Noto Sans for ₹ and Indic text) | Receipts, demand/allotment letters; pure JS, no headless browser in production |
| Payments | razorpay (official Node SDK), Phase 9 | Subscriptions + webhook verification |
| API docs | swagger-ui-express + hand-written OpenAPI YAML per module | Yup has no reliable OpenAPI generator; contract tests keep YAML honest |
| Tests | vitest, supertest, @testcontainers/postgresql, playwright, @testing-library/react | See TESTING_STRATEGY |
| Decimal | Prisma.Decimal (decimal.js, bundled) | No extra money library |
| IDs | uuid (v7) | Time-ordered UUIDs |

## 14. Decisions requiring approval

| ID | Decision | Recommendation | Alternative |
| --- | --- | --- | --- |
| D-1 | Same-origin deployment: proxy routes `/api/*` to Express | **Yes** | Separate `api.` subdomain (needs CORS, cross-subdomain cookies) |
| D-2 | Add `packages/shared` workspace | **Yes** | Duplicate schemas/enums in FE and BE |
| D-3 | Active org = URL slug + `X-Organization-Id` header, verified every request | **Yes** (multi-tab safe) | Org stored server-side in session (one org per login session) |
| D-4 | Postgres RLS on all tenant tables from Phase 2 | **Yes** | App-level scoping only |
| D-5 | Market focus: India-first (INR, GST, RERA, Indian date/number formats), currency stored per org | **Yes** | Multi-country from day one |
| D-6 | Malware scanning: Amazon GuardDuty Malware Protection for S3 in prod; ClamAV container locally | **Yes** | Self-hosted ClamAV everywhere |
| D-7 | Accounting depth: double-entry GL foundation + sub-ledgers (receivables, payables) + **Tally export**; statutory GST returns deferred pending CA review | **Yes** | Full statutory accounting in-house |
| D-8 | "Super Admin" = Buildora platform staff (`platform_users`, separate admin area), **not** an org role | **Yes** | Super Admin as an org-level role |
| D-9 | Test runner: Vitest (BE + FE), Playwright (E2E), Testcontainers for real Postgres | **Yes** | Jest |
| D-10 | Subscription billing: plans + limits in Phase 4 schema, **Razorpay** integration in Phase 9 (see `PRODUCT_REQUIREMENTS.md` §6) | **Decided** (product owner chose Razorpay; plans delegated) | — |
| D-11 | Customer portal is a separate identity realm (`customer_portal_users`), Phase 8 | **Yes** | Customers as org members |
| D-12 | AWS region ap-south-1 (Mumbai) for data residency | **Yes** | Other |

## 15. Architectural risks

| Risk | Impact | Mitigation |
| --- | --- | --- |
| RLS + Prisma: every query must run in a transaction with `SET LOCAL` | Slight latency; long transactions hold pool connections | Keep transactions short; one transaction per request service call; benchmark in Phase 2; PgBouncer in transaction mode is compatible with `SET LOCAL` |
| Prisma cannot express partial indexes/RLS/CHECKs in schema | Drift between `schema.prisma` and DB | Raw SQL migrations + a CI check that applies migrations to an empty DB and runs `prisma migrate diff` |
| Composite FKs with Prisma (shared `organizationId` across relations) | Awkward relation writes | Use scalar FK writes (unchecked inputs); validate in Phase 2 spike before broad use |
| Scope size (20 modules) | Delivery risk | Strict phase gates; MVP cut line after Phase 6 (`DEVELOPMENT_ROADMAP.md`) |
| Tax/legal compliance (GST, TDS 194-IA, RERA) | Legal exposure | Configurable tax engine; no compliance claims without CA/legal review |
