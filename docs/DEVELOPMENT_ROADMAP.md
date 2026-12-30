# Development Roadmap

Status: **Phase 0 approved (2026-12-25). Phases 1–6 complete (MVP release candidate). Phase 7 in progress: slices 7.1–7.5 done.**

Phase 6 is delivered in slices: **6.1 projects & property inventory (done)**, **6.2 customers & CRM
(done)**, **6.3 bookings (done)**, **6.4 finance (done)**, **6.5 PDF documents (+ payment proof
attachments) (done)**, **6.6 dashboard & sample data (done)**, **6.7 end-to-end tests & release
candidate (done)**.

Phase 7 (operations) is delivered in slices, purchasing first: **7.1 vendors & contractors
(done)**, **7.2 inventory (items, warehouses, stock ledger) (done)**, **7.3 approvals engine (done)**, **7.4 purchasing
(request → quotation → purchase order → goods receipt) (done)**, **7.5 vendor bills, vendor payments &
expenses (done)**, 7.6 construction (milestones, work orders, daily site reports, inspections).

Phase 7.5 results: payables and expenses (`modules/payables`, **Finance → Bills, Vendor payments,
Expenses**), all posting to the general ledger. **Bills against a purchase order** ("Record bill" on
the order) can charge at most what was received and not billed yet; at the order's rate and GST
they post at once (Dr Materials inventory, Dr GST input credit, Cr Vendors payable, Cr TDS payable),
a different rate or GST slab waits for approval and the difference goes to Purchase price variance.
**Bills without an order** (services, rent, utilities) go to expense accounts and always need
approval. **TDS** per bill (section and rate on the value before GST): the vendor is owed the total
minus TDS. A supplier invoice number is accepted once per vendor; an unpaid bill can be cancelled
with a reversing entry. **Vendor payments** (`VPAY-00001`) pay one or more bills of a vendor, are
approved before money moves, go by bank transfer only to the vendor's approved bank account, are
marked paid with the bank reference (posting Dr Vendors payable, Cr bank) and are reversed only by a
second person; a retried request never prepares a payment twice (Idempotency-Key). **Expense
claims** (`EXP-00001`): staff list what they spent with receipts attached, approval books the
expense, and someone else reimburses it from a bank or cash account. Invoice copies and receipts are
private files following the bill or claim. Two additive migrations (`20270101090000_payables`: six
tables, five enums, RLS, CHECKs incl. four-eyes, status/immutability triggers, privileges, file links
on documents, ten new permissions granted to existing Owner roles; `20270101090100_payables_approval_types`:
three approval document types). Template changes (new organizations): Accountant enters bills,
prepares and pays vendor payments and reimburses claims; Procurement Manager sees bills. A member
without demands access who opens Finance now lands on the first finance page they may use. Not yet:
TDS deposits and returns, CGST/SGST vs IGST split, GST as cost for developers without input credit,
posting stock issues to project cost in the ledger, vendor advances and debit notes, payables
ageing report, sample data for payables. 915 automated tests (backend 580, frontend 240, shared 88, end-to-end 7;
the end-to-end suite was not rerun: payables are not on the MVP path).

Phase 7.4 results: purchasing (`modules/procurement`, **Procurement** screens). Stores and sites
raise purchase requests (`PR-00001`) for a store, approved through the approvals engine in the
request's project. Purchasing records suppliers' quotations (`QT-00001`, a rate and GST slab per
item) and compares them side by side with the lowest rate marked, then raises a purchase order
(`PO-00001`) from the chosen quotation or directly, never for more than the request still needs.
GST per line (0/5/12/18/28 %), with taxable value, GST and total; approval rules use the total.
Approved orders print as a PDF, are marked as sent, and can be cancelled (nothing received) or
closed (partly received; the rest can be ordered again). Goods receipts (`GRN-00001`) put the
accepted quantity into the order's store at the order rate (a RECEIPT stock movement) and record
rejected goods separately; the movement page links back to the order. Nobody approves their own
request or order. No accounting entries yet (7.5). Two additive migrations
(`20261231180000_purchasing`: six tables, three enums, CHECKs, status/immutability triggers,
privileges, and receipt links on stock documents; `20261231180100_receipt_rejected_lines`: lets a
receipt line record only rejected goods). Template change: Inventory Manager may view orders and
receive goods (new organizations; existing ones can add it in Roles & Permissions). Not yet: sample
data for purchasing, quotation validity reminders, tolerance over the ordered quantity, returns to
suppliers, ledger postings. 893 automated tests (backend 570, frontend 235, shared 81, end-to-end 7;
the end-to-end suite was not rerun: purchasing is not on the MVP path).

Phase 7.3 results: one approvals engine (`modules/approvals`, **Approvals** inbox and **Settings →
Approval rules**). Admins set rules per document type: from an amount, for one project or all
projects, with 1–5 ordered steps, each a role; without a rule one person with the type's approve
permission decides, so nothing needs setting up. Steps are copied into each request, so rule edits
affect only later documents. The requester never decides and one person decides at most one step
(service and database triggers); decided requests are frozen. Stock adjustments moved onto the
engine (their own decision route was removed; the document page shows the steps and Approve/Reject
when it is the member's turn). Inbox tabs: Waiting for me, Requested by me, All (settings
managers). Deleting a role used by a rule now gives a clear 409. Two additive migrations
(`20261231150000_approvals_engine`: four tables, three enums, CHECKs, triggers, privileges, and
approval requests for adjustments already waiting; `20261231150100_approval_request_label_guard`:
freezes the document label and rule name too). No new permissions. Purchase requests/orders (7.4)
and vendor bills (7.5) will plug in. Not yet: specific members as approvers, notifications and
reminders, delegation. 873 automated tests (backend 559, frontend 229, shared 78, end-to-end 7; the
end-to-end suite was not rerun: approvals are not on the MVP path).

Phase 7.2 results: materials inventory (`modules/stock`, **Inventory & materials** screens). Items
with gapless codes (`ITM-00001`), a unit and a reorder level ("Low stock"); central stores and
project site stores (a site store issues only to its project). Movements as numbered documents with
up to 50 lines: issue to site, return from site (at most what was issued there, at the value
charged), transfer between stores (same value out and in), and adjustments (opening stock, count
difference, damage) that change stock only after someone other than the requester approves them.
Weighted average cost per store with exact decimal maths; stock never goes negative (new error code
`INSUFFICIENT_STOCK`); balance rows are locked in a fixed order so concurrent postings wait instead
of overselling (tested with two racing issues). The stock ledger is append-only and decided
documents are frozen (database triggers and privileges). Reports: stock in hand, item ledger with
balance after each movement, project consumption. One additive migration
(`20261231120000_materials_inventory`: six tables, three enums, CHECKs incl. four-eyes, two
triggers, privileges; no existing table changes). No new permissions (the `inventory.*` keys and
role templates already existed). The sample organization now has two stores, six materials and an
opening-stock adjustment waiting for approval. Not yet: posting stock value to the general ledger
(with 7.4/7.5), material requests, an item picker for more than 100 items. 854 automated tests
(backend 549, frontend 223, shared 75, end-to-end 7; the end-to-end suite was not rerun: inventory
is not on the MVP path).

Phase 7.1 results: one vendor list for suppliers and contractors (a firm can be both), with gapless
codes, GSTIN/PAN checks, one active vendor per GSTIN, kind-based visibility (`vendor.*` for
suppliers, `contractor.*` for contractors), archive, and bank accounts guarded by four-eyes
approval: a new or changed account waits until someone other than the person who entered it approves
it (new sensitive permission `vendor.bank.approve`: Owner, Admin, Finance Manager), the number is
stored encrypted and shown masked, and the full number is shown only through an audited 30-second
reveal. One additive migration (`20261231090000_vendors_contractors`: two tables, database CHECK for
four-eyes, history trigger, Owner role of existing organizations gets the new permission). The
sample organization now includes five vendors, one with a bank change waiting. Vendors & contractors
screens (list, details, bank account card). 827 automated tests (backend 534, frontend 216, shared 70, end-to-end 7; the end-to-end suite was not rerun for this slice: vendors are not on the MVP path).

Phase 6.7 results: Playwright end-to-end tests in a new `e2e/` workspace (`yarn e2e`), run
against a real API (port 4100, `buildora_test`, real rate limits, emails as files) and a production
build of the web app (port 3100, own `.next-e2e` folder), beside `yarn dev`, and added to CI. They
cover sign-up → email verification → sign-in → organization, and the MVP path project → building →
units → payment plan → lead → customer → hold → confirmed booking → demand → payment → receipt PDF
(checked to be a real PDF), plus a second organization that cannot open the first one's workspace or
booking. Fixes found on the way: five places ran two queries at once inside one transaction (now one
after another); the confirmation dialog's footer could cover its last line. Release checks: format,
lint, typecheck, build and every suite green; dependency audit unchanged (development tooling only,
`docs/SECURITY.md` §4). Known upstream issue: Prisma 7.10's engine itself still triggers a `pg`
deprecation warning (fix with a future Prisma upgrade). Still open for later: end-to-end tests for
invite → accept and organization switching. 791 automated tests (backend 503, frontend 211, shared
70, end-to-end 7).

Phase 6.6 results: the workspace dashboard (one `GET /organization/dashboard` call; headline
figures, six-month sales and collections chart, unit availability by project, overdue demands, my
follow-ups and holds expiring soon; each section only for members who may see that area and only
for their projects) and "Try with sample data" — a separate sample organization filled through
the normal services, with a banner and a close action instead of deletion (one additive migration,
`organizations.is_sample`). Charts use Recharts with colours checked for colour-blind safety in
light and dark mode, plus table views. 762 automated tests (backend 493, frontend 199, shared 70).

Phase 6.5 results: private file storage with two drivers (S3 with presigned POST/GET for
production; a local disk driver with HMAC-signed links for development, refused in production),
three-step uploads checked on completion (exact size, file signature, scanner seam), payment proof
attachments (cheque photo, UPI screenshot, deposit slip) and the organization logo, the letterhead &
bank details settings page, and one PDF engine (pdfmake, no network or file access) producing
receipts (first copy ORIGINAL, later copies DUPLICATE, every copy logged; VOID once bounced or
reversed), receipt emails with the PDF attached, demand letters, allotment letters and booking forms.
PDFs are rendered on request and never stored (the PRD's background job and S3 copies are not needed
while generation is fast; revisit with bulk printing). Customer contact details are printed only for
members with `customer.view`. 739 automated tests (backend 478, frontend 191, shared 70).

Phase 6.4 results: GL foundation (system chart of accounts per organization, fiscal years with
closing, manual journals draft → post by a second person → reverse, gapless numbers, trial balance
and account ledger), demands for booked instalments (issue, cancel with reversal, overdue), payments
with a required `Idempotency-Key` (cleared or cheque → clear / bounce, reversal by a second person),
automatic or explicit allocation, receipts, the booking statement, and the finance screens (finance
area, booking account card, chart of accounts settings). Posted entries are immutable in the
database and every posted entry must balance at COMMIT. Booking cancellation now settles the money in
the same transaction (open demands cancelled, refund payable and cancellation charges posted;
refused while cheques await clearance) and transfers are refused while demands are open. Payment
integrity is tested with 5 parallel retries of one key and 6 parallel payments racing for one
demand (never over-allocated). Payment proof photos move to 6.5 (file storage). 685 automated tests.

Phase 6.3 results: payment plan templates (instalments totalling 100%, on booking / days after /
stage), bookings with hold → confirm → approval → agreement → registration, release, lazy hold
expiry, cancellation (terms recorded; refunds in 6.4) and transfer to a new owner (successor
booking). Double booking is prevented by a unit row lock plus a database unique index (tested with
8 simultaneous holds). Prices are frozen at confirmation, the schedule is generated, the unit and
lead follow the booking, and approvals need a second person. Booking, payment plan and hold
screens. 646 automated tests.

Phase 6.2 results: leads (sources, pipeline statuses, assignment, project-scoped visibility,
duplicate warnings), timeline, follow-ups and site visits, lead → customer conversion, customers
with gapless codes, KYC (encrypted PAN with audited reveal, Aadhaar last 4 only), CRM and customer
screens. A second review fixed 6 security issues (duplicate check leaking other leads, customer
contact details in the audit log, PAN reveal without `customer.view`, phone/email/search text in
access logs, `mailto:` parameter injection, visited-project check on site visits) and 10 workflow
bugs (orphaned follow-ups after reassignment, LOST/deleted leads keeping reminders and visits,
WON leads still editable, impossible dates, empty ids, text searches matching phones, customer
list paging). 592 automated tests.

Phase 6.1 results: projects (plan limit, optimistic locking, archive), buildings with automatic
floors, units (single and bulk), pricing with extra charges and an internal floor price, manual
availability (available / blocked / not for sale), project-scoped role grants, availability chart,
units table and project screens. Alongside it, a full UI polish pass (responsive shell, dialogs,
scrollbars, sortable/paginated tables), a My profile page, and a backend review that fixed 9 bugs.

Phase 5 results: role editor with escalation guards, audit log (same-transaction, append-only,
screen with filters), two-factor authentication (authenticator app + recovery codes), organization
setting to require two-factor, route registry audit (unguarded tenant routes stop startup),
generated route × role permission test, permission denials in the security log, stricter rate
limits on password/MFA changes, nonce-based Content-Security-Policy. Project-scoped grants moved to
Phase 6 (they need the projects table). 260 automated tests.

Phase 4 results: registration, email verification, login with lockout, refresh rotation with
reuse detection, logout, password reset and change, device sessions, CSRF protection, rate limiting
(Redis/Memurai-backed when configured), organization onboarding with a 14-day trial, invitations,
member management with privilege-escalation guards, and the real workspace UI (sign-in pages,
workspace picker, members, account security). MFA moved to Phase 5. 184 automated tests.

Phase 3 results: design tokens, app shell (sidebar, header, organization and project switchers,
Ctrl+K search, quick create, notifications, user menu), DataTable, forms, dialogs, drawer,
empty/loading/error states. 30 frontend tests including axe accessibility checks. Preview pages
`/design-system` and `/preview/workspace` (development only).

Phase 2 results: all applicable SEC-TEN tests pass (TEN-01 to TEN-10, TEN-14 to TEN-16, plus
suspension and cache-invalidation tests). Spike: Prisma accepts composite foreign keys that
share `organizationId` across relations (works with scalar writes); RLS overhead is about
+2 ms p95 (target < 5 ms). Redis was **not** needed: the permission cache is version-keyed and
in-process (see `TENANT_ISOLATION.md` §3.2).

Phase 1 notes: Docker is not installed on the development machine, so local development uses
the native PostgreSQL 16 service, and Docker Compose is provided for when Docker is available.
Redis, MinIO, Mailpit and ClamAV are in the compose file but not yet used. Redis becomes
required with rate limiting and sessions (Phase 4) and must be installed by then (Docker or Memurai). Phases follow the brief's order. No phase starts
before the previous phase's exit criteria pass and the product owner approves.

| Phase | Scope | Exit criteria |
| --- | --- | --- |
| **0 — Discovery & architecture** | Reference search, architecture, DB, tenancy, security, RBAC, workflows, docs | Docs reviewed; decisions D-1…D-12 approved or changed |
| **1 — Foundation** | Git init, Yarn 4 workspaces (`frontend`, `backend`, `packages/shared`), Next.js + Express (TS strict), ESLint/Prettier, env validation, Docker Compose (Postgres 16, Redis, MinIO for local S3, Mailpit for email, ClamAV), Prisma init, DB roles init script, pino logging, error handler, health checks, OpenAPI skeleton, Vitest + Testcontainers harness, CI workflow | `yarn dev` runs both apps; health checks green; lint/typecheck/test pass in CI |
| **2 — Database & multi-tenancy** | Identity + org + membership + roles/permissions schema, `withTenant`, RLS policies + migration helper, composite FKs, authz resolution + cache, org switching API, catalogue CI checks, **Phase 2 spike: Prisma composite FK ergonomics + RLS transaction overhead benchmark** | All SEC-TEN tests pass; benchmark acceptable (< 5 ms p95 overhead) |
| **3 — Design system** | Tokens, typography, shell, sidebar, header, switchers, DataTable, forms, dialogs, drawers, states, `Can` | Storybook-style showcase page; component tests; accessibility checks |
| **4 — Auth & onboarding** | Register, verify email, login/logout, refresh rotation + reuse detection, password reset, sessions UI, create org (seeding), invitations, member management, MFA (optional), subscription schema | SEC-AUTH/SES tests pass; E2E signup → org → invite |
| **5 — RBAC & security** | Role editor, permission assignment, project scopes, escalation guards, route registry audit, audit log UI, security events, rate limits tuned | RBAC matrix tests (AC-01) + PE/IDOR tests pass |
| **6 — Core ERP (MVP)** | Dashboard, projects, property hierarchy & pricing, customers & KYC, CRM, payment plans, bookings (hold/confirm/cancel/transfer), invoices/demands, payments (+ proof photo attachments), allocations, **PDF receipts, demand letters, allotment letters**, GL foundation (accounts, journals, posting), "Load sample project", plan-limit enforcement | Booking concurrency + payment integrity suites pass; MVP E2E path; **MVP release candidate** |
| **7 — Operations** | Vendors, contractors, inventory, procurement (PR → PO → GRN), construction (milestones, WOs, DSR, inspections), expenses, approvals engine UI, payables | Stock/PO workflow tests; three-way match tests |
| **8 — Advanced** | HR, legal & compliance, documents UI + versioning, customer portal, reports & analytics, Excel import | Report correctness tests; portal isolation tests |
| **9 — Automation** | Notifications (in-app + email), BullMQ schedules (reminders, overdue, hold expiry fan-out), **Razorpay subscriptions + webhooks**, trial/grace/read-only enforcement, Tally export, optional builder-owned Razorpay payment links, AI groundwork | Job isolation tests; Razorpay webhook signature + idempotency tests |
| **10 — Production readiness** | Security review + pentest, performance testing, DB tuning, monitoring/alerting, backups + restore drill, CI/CD to AWS, prod verification | Go-live checklist signed off |

**MVP cut line:** Phases 1–6. Phases 7+ can be sequenced by customer demand.

## Task report format (after each task)

1. What was implemented · 2. Why · 3. Files created · 4. Files modified · 5. Database changes ·
6. APIs added/changed · 7. Security considerations · 8. Tests executed · 9. Test results ·
10. Known limitations · 11. Next recommended task.
