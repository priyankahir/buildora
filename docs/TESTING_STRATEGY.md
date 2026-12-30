# Testing Strategy

Status: **Proposed (Phase 0).** A feature is not done until its tests pass (Definition of Done).

## 1. Tooling (decision D-9)

| Layer | Tool |
| --- | --- |
| Backend unit + integration | **Vitest** + Supertest |
| Real database in tests | Dedicated `buildora_test` database on the local PostgreSQL 16 (the dev machine has no Docker); a `postgres:16` service container in CI. Tests connect as `buildora_app`, exactly like production. No mocking of the DB for anything touching tenancy, transactions or constraints. Testcontainers can replace this once Docker is available. CI sets `REQUIRE_DB_TESTS=true` so database tests can never be silently skipped |
| Frontend unit/component | Vitest + React Testing Library + MSW (mock API at network level) |
| End-to-end | **Playwright** (`e2e/` workspace, since Phase 6.7): a real API on port 4100 (`buildora_test`, emails as `.eml` files) behind a production build of the web app on port 3100 (its own `.next-e2e` folder), driven by the installed Chrome locally and Playwright's Chromium in CI. Runs beside `yarn dev` |
| API contract | Responses validated against the OpenAPI spec in integration tests |
| Static | `tsc --noEmit` (strict), ESLint (incl. import boundaries, no-raw-prisma, no-unsafe-raw-sql), Prettier check |

## 2. Test layers

| Layer | What | Examples |
| --- | --- | --- |
| Unit | Pure business rules | Price/area calculations, schedule generation (sum = 100%), refund computation, permission resolution (union of org + project grants), state-machine transition tables, Decimal rounding |
| Validation | Yup schemas (shared FE/BE) | Required fields, max lengths, money string format, enum whitelists, stripped server-owned fields |
| Integration | API + real DB | CRUD per module, pagination/sort/filter, constraint violations → correct HTTP codes, audit rows written in same transaction |
| Tenant isolation | `SECURITY_TEST_PLAN.md` SEC-TEN | Mandatory for every new tenant table/endpoint (a shared helper runs the standard cross-tenant suite against any resource) |
| Security | `SECURITY_TEST_PLAN.md` | Auth, sessions, RBAC matrix, CSRF, files, finance |
| Workflow / concurrency | Multi-step and parallel | 20 parallel holds on one unit → exactly 1 success; hold expiry; confirm after expiry rejected; concurrent payment allocations; concurrent stock issue never goes negative; idempotent payment replay |
| Frontend | Components and flows | Forms show server and client validation errors; permission-hidden actions; empty/error states; org switch clears cache |
| E2E (critical paths) | Playwright | Built in 6.7: signup → verify email → sign in → create org; project → building → units → payment plan → lead → customer → hold → confirm → demand → payment → receipt PDF; a second organization cannot open the first one's workspace or booking. Still to add: invite → accept, org switch |

## 3. Fixtures

- Factories (typed builders) for every entity. **Every integration suite seeds at least two orgs.**
- Standard personas per org (Owner, Admin, Sales Exec, Accountant, Read Only, dual-org member).
- Each test runs in a fresh schema or a truncated DB (per-file); RLS and roles are identical to production
  (tests connect as `buildora_app`, never as owner/superuser).

## 4. Coverage expectations

- Services and business rules: ≥ 90% lines on `bookings`, `finance`, `inventory`, `rbac`, `tenant`.
- Overall backend: ≥ 80%. Coverage is a floor, not the goal; the concurrency and isolation suites are mandatory regardless.
- Frontend: critical forms and shared components covered; E2E for critical paths.

## 5. CI pipeline (Phase 1 onwards)

`install (frozen lockfile) → lint → typecheck → unit → integration (Testcontainers) →
migration drift + RLS catalogue check → build → E2E (on main/PR label) → audit`.
A red pipeline blocks merging.

### Running the end-to-end tests

`yarn e2e` builds the web app into `frontend/.next-e2e`, starts both servers, prepares
`buildora_test` (migrations + permission catalogue) and runs `e2e/tests`. While writing tests,
`E2E_SKIP_BUILD=1` reuses the last build (servers still start fresh, so the API's in-memory rate
limits reset). Every test creates its own users and organizations (`newUser()` in
`e2e/support/flows.ts` never repeats an email), so nothing is deleted and runs never collide.
Emails are read from `backend/tmp/e2e-mail` (`linkFromEmail()`). Failures keep a trace,
screenshot and HTML report under `e2e/test-results` and `e2e/playwright-report` (gitignored);
CI uploads the report when the job fails.

## 6. Performance testing (Phase 10)

k6 scenarios on a production-like dataset: unit grid listing, lead search, dashboard, payment
recording under concurrency; `EXPLAIN ANALYZE` review of the top 20 queries.
