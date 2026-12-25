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
- **Phase 3 (design system): complete.** Brand tokens, app shell and reusable components.
  Preview (development only): http://localhost:3000/design-system and
  http://localhost:3000/preview/workspace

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
