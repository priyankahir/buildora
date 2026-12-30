# Buildora

**One Platform. Every Project. Complete Control.**

Buildora is a multi-tenant Real Estate ERP SaaS for builders, developers and
construction companies: projects, property inventory, CRM, bookings, finance,
procurement, inventory, construction, HR, documents and reporting — each builder
organization in its own isolated workspace.

## Status

- Phase 0 (architecture): approved 2026-12-25.
- Phase 1 (foundation): complete.
- Phase 2 (database & multi-tenancy): complete. Organizations, memberships, roles and
  permissions with PostgreSQL Row-Level Security, proven by automated isolation tests.
- Phase 3 (design system): complete. Brand tokens, app shell and reusable components.
  Preview (development only): http://localhost:3000/design-system and
  http://localhost:3000/preview/workspace
- Phase 4 (sign-in & onboarding): complete. Register, verify email, sign in, sessions,
  password reset, organizations with a 14-day trial, invitations and member management.
- **Phase 6.1 (projects & property inventory): complete.** Projects, towers/floors, units (incl.
  bulk creation), pricing, availability chart, project-level access. Plus a responsive UI polish
  pass and a My profile page.
- Phase 5 (roles & security): complete. Role editor, audit log, two-factor sign-in
  (authenticator app + recovery codes), "require two-factor" setting, strict browser security policy.

## Trying it locally

1. `yarn dev`, then open http://localhost:3000/register and create an account.
2. Emails are not sent in development. They are saved as files in `backend/tmp/mail/`.
   Open the newest `.eml` file (double-click opens it in Outlook or Windows Mail, or open it in
   Notepad) and follow the **Verify email** link.
3. Sign in, create your organization, and invite colleagues from **Settings → Members**.

## Redis / Memurai (rate limiting)

Sign-in and other sensitive endpoints are rate-limited. With Redis, the counters are shared and
survive API restarts. Install **Memurai Developer** (Redis for Windows) once, in a PowerShell
window opened with **Run as administrator**:

```powershell
winget install --id Memurai.MemuraiDeveloper
```

Then, in `backend/.env`, replace the line `# REDIS_URL=redis://localhost:6379 ...` with
`REDIS_URL=redis://localhost:6379` and restart `yarn dev`. The readiness check
(http://localhost:3000/api/v1/health/ready) then shows `"redis":"ok"`. Without Redis, development
still works with in-memory counters. Production requires Redis.

## Getting started (Windows)

Requirements: Node.js 24.8+, Corepack (bundled with Node), PostgreSQL 16 (native
install or Docker).

```powershell
corepack enable
yarn install

# One-time database setup: creates backend/.env (+ .env.test) with random passwords,
# then the roles and databases. psql asks for your PostgreSQL "postgres" password.
powershell -ExecutionPolicy Bypass -File scripts\setup-local-db.ps1

yarn dev        # API on http://localhost:4000, web on http://localhost:3000
```

Open http://localhost:3000. The status card should say **"API and database ready"**.
API docs (development only): http://localhost:3000/api/docs

| Command | What it does |
| --- | --- |
| `yarn dev` | Run API, web app and shared package in watch mode |
| `yarn test` | All tests (database tests use `buildora_test`) |
| `yarn e2e` | End-to-end browser tests (Playwright; ports 3100/4100, beside `yarn dev`) |
| `yarn lint` / `yarn typecheck` / `yarn format:check` | Quality checks (also run in CI) |
| `yarn build` | Production builds of all workspaces |
| `yarn db:migrate` | Apply database migrations to `buildora_dev` (run after pulling new code) |
| `yarn db:seed` | Sync reference data (permission catalogue) into `buildora_dev` |

Using Docker instead of native PostgreSQL: copy `docker/.env.example` to `docker/.env`, then
`docker compose -f docker/docker-compose.yml up -d`. Redis, Mailpit and MinIO in the same file
are needed from Phase 2 onwards.

## Repository layout

```text
backend/          Express API (TypeScript, Prisma 7, Yup) — modules in src/modules
frontend/         Next.js 16 App Router web app (Tailwind v4)
packages/shared/  Contracts shared by both: API envelope types, error codes
docker/           Compose file and PostgreSQL role/database init SQL
scripts/          Developer scripts (local database setup)
docs/             Architecture and design documentation
```

## Documentation

| Document | Purpose |
| --- | --- |
| [Product requirements](docs/PRODUCT_REQUIREMENTS.md) | What we are building and for whom |
| [Reference project analysis](docs/REFERENCE_PROJECT_ANALYSIS.md) | Outcome of the reference-project search |
| [Architecture](docs/ARCHITECTURE.md) | System design, stack, decisions awaiting approval |
| [Tenant isolation](docs/TENANT_ISOLATION.md) | How organizations are kept apart (the most important doc) |
| [Database schema](docs/DATABASE_SCHEMA.md) | Entities, ownership, constraints |
| [Database ERD](docs/DATABASE_ERD.md) | Entity-relationship diagrams |
| [Indexing strategy](docs/DATABASE_INDEXING_STRATEGY.md) | Index rules and key indexes |
| [Migration policy](docs/DATABASE_MIGRATION_POLICY.md) | How schema changes are made safely |
| [Role & permission matrix](docs/ROLE_PERMISSION_MATRIX.md) | RBAC model, permission catalogue, default roles |
| [Security](docs/SECURITY.md) | Security architecture and threat model |
| [Security test plan](docs/SECURITY_TEST_PLAN.md) | How security is verified |
| [API documentation](docs/API_DOCUMENTATION.md) | REST conventions and planned endpoints |
| [Business workflows](docs/BUSINESS_WORKFLOWS.md) | State machines for booking, finance, procurement… |
| [Module dependencies](docs/MODULE_DEPENDENCIES.md) | Which modules depend on which |
| [Design system](docs/DESIGN_SYSTEM.md) | Brand, tokens, layout, components |
| [Testing strategy](docs/TESTING_STRATEGY.md) | Test layers and tooling |
| [Development roadmap](docs/DEVELOPMENT_ROADMAP.md) | Phases, exit criteria |
| [Deployment guide](docs/DEPLOYMENT_GUIDE.md) | Target environments (planned) |
