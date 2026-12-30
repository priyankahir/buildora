# Buildora — working rules for Claude Code

Buildora is a multi-tenant Real Estate ERP SaaS. Read `docs/ARCHITECTURE.md` and
`docs/TENANT_ISOLATION.md` before touching any backend or database code.

## Current phase

Phase 0 approved (2026-12-25). **Phases 1–6 complete (MVP release candidate). Phase 7 (operations)
in progress, purchasing first: 7.1 vendors & contractors, 7.2 inventory, 7.3 approvals engine,
7.4 purchasing and 7.5 payables & expenses done;** next 7.6 construction.

Payables patterns (Phase 7.5, `modules/payables`):
- Bills, vendor payments and expense claims are organization-wide (`finance.bill.*`,
  `finance.vendor_payment.*`, `finance.expense.*`); claims are seen by the claimant, or by
  `finance.expense.view|approve|reimburse` (`canSeeClaim`) → else 404.
- A PO bill locks the purchase order row first; billable = accepted (receipt lines) − billed
  (`billedByOrderLine`, open bill statuses). Order rate/GST → posted at once; anything else, and
  every direct bill, through `openApproval`. Outstanding = payable − paid − held (`heldByBill`).
- Every posting is `postEntry`/`reverseEntry` with a payables source type and the system accounts
  in `SYSTEM_ACCOUNTS` (1400, 1500, 2400–2600, 5200–5400). Payments lock bills in id order, need an
  `Idempotency-Key`, and bank modes need the vendor's ACTIVE bank account (again when paid).
- Four eyes: reverse ≠ marked paid; reimburse ≠ claimant (service + CHECK).

Purchasing patterns (Phase 7.4, `modules/procurement`):
- Requests follow their project (`holdsForRequest`/`requestVisibilityWhere`, requester always sees
  own → else 404); quotations, orders, receipts are org-wide. Suppliers via `loadSupplier`
  (`vendor.view`, active `isSupplier`).
- Ordering locks the request row first (then the quotation); "still to order" comes from
  `orderedByRequestLine` (open orders count full quantity, CLOSED only what was received).
- Money per line only via `lineAmounts`/`sumAmounts` (`procurement.mapper.ts`, half-up to paise);
  approval amount = total with GST. INVALID_STATE is 422, stale version 409.
- A goods receipt is a RECEIPT stock document (`purchase_order_id` required by CHECK) posted with
  `planMoves`/`writeMoves` at the PO rate; rejected quantity lives on the line, not in stock. 7.5
  bills match against PO lines and receipt lines.

Approval patterns (Phase 7.3, `modules/approvals`):
- A document that needs approval calls `openApproval(tx, ctx, { entityType, entityId, entityLabel,
  amount, projectId })` in its own transaction and registers an `ApprovalHandler` (`onApproved`,
  `onRejected`) in `app.ts`; the engine calls it in the decision's transaction. New types extend
  `APPROVAL_ENTITY_TYPES`, `APPROVAL_DEFAULT_PERMISSION` and the frontend `approvals/links.ts`.
- Lock order: the approval request first, then the document. Withdrawals call `cancelApproval`
  before locking the document. Handlers re-check the document is still waiting.
- Steps are copied from the rule (role per step) or one default step (the type's approve
  permission). Requester never decides; one person at most one step (service + triggers).
- Documents show `approval: ApprovalRequestDto | null` (`approvalFor`) and the shared
  `ApprovalCard`; never build a module-specific approve route.

Stock patterns (Phase 7.2, `modules/stock`; the older `modules/inventory` is property units):
- Every stock movement goes through `planMoves` → `writeMoves` (`stock-posting.ts`) in the caller's
  transaction: it locks balance rows in (warehouse, item) order, values at weighted average cost
  (`Prisma.Decimal`, whole quantity takes whole value) and throws `INSUFFICIENT_STOCK` before writing.
  Goods receipts (7.4) add a RECEIPT document with IN moves carrying the PO rate.
- Ledger rows and document lines are append-only; a document changes only while PENDING_APPROVAL
  (triggers). Corrections are new documents. Take the document number after planning (gapless).
- Adjustments go through the approvals engine (default step `inventory.adjust.approve`; requester
  never decides; DB CHECK too).

Vendor patterns (Phase 7.1, `modules/vendors`):
- One `vendors` list; `isSupplier` → `vendor.*`, `isContractor` → `contractor.*`. See = view of ANY
  kind (`vendorVisibilityWhere`, `loadVendor` → 404); change = manage of EVERY kind before and after
  (`assertCanManageVendor`). Routes use `requireAnyPermission` (org-wide any-of); later modules that
  pick a vendor (POs, work orders) must check the kind they need.
- Payments to vendors may only use the `ACTIVE` bank account. Bank rows are history (trigger): a
  change is a new PENDING row, approved by someone other than the requester (`vendor.bank.approve`).
- Requests carrying identity or bank numbers use `validateSensitive` (422s never echo values).

End-to-end tests (Phase 6.7, `e2e/` workspace, Playwright):
- `yarn e2e` (or `E2E_SKIP_BUILD=1 npx playwright test` in `e2e/` while iterating): API on 4100 with
  `buildora_test`, web build in `frontend/.next-e2e` on 3100; runs beside `yarn dev`.
- Tests sign up their own users with `newUser()` and read links with `linkFromEmail()`; select
  elements by role and label (as a user sees them), never by CSS classes. Extend `mvp-flow.spec.ts`
  when a new step joins the main path.
- Inside a transaction (`tx`) run queries one after another, never `Promise.all` (one connection).

Dashboard & sample data patterns (Phase 6.6, `modules/dashboard`, `modules/sample-data`):
- `GET /organization/dashboard` is `allowAnyMember()`; each section is computed only when
  `projectsWith(ctx, key)` is non-empty and is filtered to those projects. New dashboard figures
  follow the same rule (a null section, never a 403).
- Sample data is a separate `is_sample` organization, generated through the real services with the
  owner's verified context; it is closed, never deleted. Modules that should appear in the sample
  extend `sample-generator.ts` (inputs validated with the shared Yup schemas).
- Charts: Recharts with the `--chart-*` tokens (validated light/dark steps), a legend, a hover
  tooltip with exact values and a "Show as table" view. Read the dataviz skill before adding one.

Documents patterns (Phase 6.5, `modules/documents`):
- Files are private: ticket (`upload-url`) → bytes → `complete` (size, magic bytes, `FileScanner`).
  Storage keys are server-made (`storageKey()`); user file names are metadata only.
- Every file follows the permission check of the record it belongs to (`assertEntityAccess`);
  download links are issued only after it. New file categories extend `UPLOAD_RULES`,
  `CATEGORY_ENTITY` and add a nullable FK column on `documents`.
- PDFs: build a definition in `pdf/templates.ts` from plain data, render with
  `renderWithLetterhead`; never let pdfmake load URLs or files. Contact details only with
  `customer.view`. Receipt copies go through `printReceipt` (ORIGINAL once, then DUPLICATE).
- `SELECT pg_advisory_xact_lock(...)` must use `$executeRaw` (it returns `void`).

Finance patterns (Phase 6.4, `modules/finance`):
- Every posting goes through `postEntry`/`reverseEntry` in `ledger.ts` inside the caller's
  transaction; corrections are reversing entries (DB triggers block edits of posted entries).
- Receivables lock the booking first (`lockBookingForFinance`), then rows via `lockRows` (id order).
- `POST /finance/payments` needs an `Idempotency-Key`; the frontend creates one per dialog opening.
- Bookings call finance hooks in their own transaction (`booking-finance.ts`): cancel →
  `postBookingCancellation`, transfer → `assertNoOpenDemands`.
- Four-eyes: journals are posted, and payments reversed, by someone other than the author.

Booking patterns (Phase 6.3, `modules/bookings`):
- Lock order is always unit → booking → lead (`lockUnitRow` / `lockBooking`); access via
  `assertBookingPermission(ctx, projectId, key)` with the project from the booking/unit row.
- Any read of bookings or units calls `expireDueHolds` first (lazy expiry, `SKIP LOCKED`, System audit).
- Direct confirmation and approval share `completeConfirmation`; money math only in
  `booking-pricing.ts` with `Prisma.Decimal` (half-up to paise, last instalment takes the remainder).

CRM patterns (Phase 6.2):
- Personal fields (phone, email, address, DOB, notes) go into audit records only via
  `redactedChanges()` from `modules/audit/audit.writer.ts` — never their values.
- Every change to a lead or its follow-ups/visits takes `lockLead` first; WON leads are read-only
  (`assertNotWon`); a lead that stops being worked goes through `closeOutLead`.
- Lists page with a keyset filter (`id < cursor` or `crm-cursor.ts`), never Prisma's row cursor.

Project-scoped patterns (Phase 6.1):
- Project resources use `requireScopedPermission(key)` on the route and
  `assertProjectPermission(ctx, projectId, key)` in the service, with the project id read from the
  database row (never the request). Lists filter with `projectsWith(ctx, key)`.
- Updates of versioned records use `updateMany({ where: { id, version } })` → `VERSION_CONFLICT`.
- Rows that bookings will change must be read with `loadUnitForUpdate` (row lock) before
  checking their status.
- Money/area inputs use `moneyString()`/`areaString()`/`percentString()` from `@buildora/shared`.

Security patterns (Phase 5):
- Mount tenant routers with `registry.mount(...)` in app.ts; every route needs `requirePermission()`
  or `allowAnyMember()` or the API will not start. The route × role test picks new routes up.
- Every change worth auditing calls `writeAudit(tx, actor, …)` INSIDE the same `withTenant`
  transaction; add new actions to `AUDIT_ACTIONS` in `packages/shared/src/security.ts`. Never put
  secrets in before/after.
- Pages are rendered per request (nonce CSP in `frontend/src/proxy.ts`); never add inline scripts
  without the nonce. Header-auth tests can claim MFA with `TEST_MFA_HEADER`. See `docs/DEVELOPMENT_ROADMAP.md`.

Auth patterns (Phase 4):
- Browser → API only through `frontend/src/lib/api-client.ts` (cookies, CSRF header, org header,
  one refresh-and-retry). Never read or store tokens in frontend code.
- Every unsafe request needs CSRF: backend tests use `withCsrf()` (header-auth tests) or
  `BrowserClient` (real cookie sessions) from `backend/src/test`.
- Global auth tables are accessed with the plain Prisma client; tenant tables only via `withTenant`.
  Invitation lookups use `withInvitationToken` + `bindInvitationTenant`.
- Role grants always go through `assertCanGrantRoles` (escalation guards) in `modules/authz/grant-guards.ts`.
- Development emails are `.eml` files in `backend/tmp/mail` (open them to click links).
- On Windows, stopping a background `yarn dev` can leave child `node` processes on ports
  3000/4000; check and stop them before restarting.

Frontend patterns (Phase 3):
- Build screens from `components/shared` + `components/layout`; never raw hex colours, use tokens.
  Text in status colours uses `text-*-text` variants (AA contrast).
- Light/dark/device theme via `next-themes` (switch in the user menu): every colour must be a token
  with a `.dark` value; text on destructive fills uses `text-destructive-foreground`, not `text-white`.
- Tabs: `components/ui/tabs.tsx` with a `min-h-*` per `TabsContent`. Cursor rules live in
  `globals.css`; never add `cursor-default` to interactive elements. See `docs/DESIGN_SYSTEM.md`.
- Tables: `dataTableColumns<T>()` columns at module scope; server-side sorting and cursor pagination.
- Forms: `useYupForm(sharedSchema)` + `TextField`/`SelectField`/`TextareaField` + `FormDialog`.
- TanStack Table is **v9** (`useTable`, `tableFeatures`, `table.FlexRender`); read
  `node_modules/@tanstack/react-table/skills/` before using unfamiliar APIs.
- shadcn `CommandDialog` needs an explicit `<Command>` child in this version.
- React Compiler lint rules are on: no setState in effects, no ref reads during render.
- `lib/api-client.ts` runs on Axios (fetch adapter, same-origin credentials); keep its exports and
  error mapping as the only HTTP path. Direct-to-storage uploads keep plain `fetch` (no cookies).
- Data: components use only hooks from `features/<x>/api.ts` — reads on `useQuery`, writes on
  `useApiMutation` (`lib/query.ts`, with `invalidates`); keys from the feature's factory built on
  `tenantKeys`. See `docs/DESIGN_SYSTEM.md` §"Data fetching".
- Multi-select form fields only via `components/shared/multi-select.tsx` (`react-multiselect-ui`
  with a Yarn patch in `.yarn/patches/`; re-check the patch when upgrading). Never put a CSS
  `transform` on `DialogContent`.

View as another member (after Phase 6.6, `modules/impersonation`):
- `verifyOrganizationAccess` swaps in the member's context via `applyImpersonation`; `userId`
  stays the owner's. `resolveOrganization` refuses unsafe requests (`IMPERSONATION_READ_ONLY`),
  so new write routes need nothing extra; only `DELETE /impersonation` is exempt.
- Owner only (`org.member.impersonate`, not in the Admin template), MFA required, 30 minutes,
  bound to the sign-in session, member emailed, start/stop audited.

Patterns established in Phase 2 (follow them):
- Tenant data only via `withTenant(prisma, scope, tx => …)`; repositories take `TenantTx`.
  New tenant table → follow the checklist at the top of `docs/TENANT_ISOLATION.md`.
- Routes under `/organization` are tenant routes: already behind `authenticate` and
  `resolveOrganization`; add `requirePermission('…')` on every handler.
- Validate ids with `uuidString()` from `@buildora/shared`, never Yup's `.uuid()` (rejects UUIDv7).
- Database tests: `src/test/db.ts` helpers, real `buildora_test` DB as `buildora_app`, always two orgs.
- Permission catalogue and role templates live in `packages/shared/src/{permissions,roles}.ts`;
  `yarn workspace @buildora/backend prisma db seed` syncs the catalogue.

Pinned versions (compatibility constraints, do not bump casually):
- TypeScript **6.0.x**: typescript-eslint and eslint-config-next do not support TS 7 yet.
- ESLint **9**: eslint-plugin-react (via eslint-config-next) does not support ESLint 10.
- Prisma **7.10.x**: Prisma 8 requires Node ≥ 24.11 (local Node is 24.8).
- Prisma 7 specifics: `backend/prisma.config.ts` holds the CLI datasource (owner role); the
  runtime client uses `@prisma/adapter-pg` with the app role; the generated client lives in
  `backend/src/generated/prisma` (gitignored; `prisma generate` runs before build/test/typecheck).
- Next.js 16: read `node_modules/next/dist/docs/` before using unfamiliar APIs.

## Stack (fixed — do not substitute)

- Frontend: Next.js (App Router) · TypeScript strict · Tailwind · shadcn/ui · React Hook Form
  · **Yup** · TanStack Query · Zustand · TanStack Table · Recharts · Lucide · Framer Motion (subtle only)
- Backend: Node.js · Express · TypeScript strict · Prisma · **Yup** · REST `/api/v1`
- Data: PostgreSQL (UUID PKs, NUMERIC money, TIMESTAMPTZ, RLS) · Redis · BullMQ · S3
- Tooling: **Yarn 4** workspaces (`node-modules` linker) · ESLint · Prettier · Vitest · Playwright · Docker
- Commands: `yarn dev`, `yarn test`, `yarn lint`, `yarn typecheck`, `yarn format:check`, `yarn build`
- Local DB: native PostgreSQL 16 on Windows; `scripts/setup-local-db.ps1` creates roles/databases
- Never use Zod. Never add a package without stating why and checking for overlap.

## Non-negotiable rules

1. **Tenant isolation**: every tenant-owned table has `organization_id`; every tenant
   query runs inside `withTenant(ctx, fn)` so Postgres RLS is active. Never accept an
   organization id from the client without verifying active membership on the server.
2. **Authorization is backend-only**. Hidden buttons are UX, not security. Every
   sensitive endpoint declares `requirePermission('module.resource.action')`.
3. **Money** is `NUMERIC` / `Prisma.Decimal`. Never `number`/float for amounts.
4. **Financial records are never deleted or edited after posting** — reverse instead.
5. **Critical workflows are transactional** (booking, payment, allocation, stock, posting).
6. **No secrets in code, logs, docs or commits.** Tokens live only in HttpOnly cookies.
7. **No custom-domain functionality** (registration, DNS, SSL, domain mapping) — out of scope.
8. **Database safety**: explain every migration; never reset/drop/destructive-migrate
   without explicit approval. Follow `docs/DATABASE_MIGRATION_POLICY.md`.
9. Module layout: `routes → controller → service → repository`, Yup schemas in
   `validation`, tests beside the module. No business logic in controllers.
10. Keep docs in `docs/` in sync with the implementation.

## Definition of done

Requirements met · Yup validation · permissions enforced · tenant isolation tested ·
loading/empty/error states · tests + `tsc` + lint pass · docs updated · no known
critical security issue. Report per `docs/DEVELOPMENT_ROADMAP.md` §"Task report format".

## Explaining work

The product owner is not necessarily a backend/DB/infra expert. Explain decisions in
plain language, briefly. Ask before destructive operations or unapproved features.
