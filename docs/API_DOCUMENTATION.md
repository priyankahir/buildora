# API Documentation (conventions and planned surface)

Status: **Proposed (Phase 0).** The authoritative, endpoint-level reference will be the OpenAPI
3.1 spec served at `/api/docs` (non-production) from `backend/openapi/*.yaml`. Contract tests
validate real responses against it. This document defines the conventions.

## 1. Basics

- Base path `/api/v1`. Breaking changes → `/api/v2` for the affected resources; `v1` is
  supported for a published deprecation window.
- JSON only, UTF-8; `camelCase` fields; ISO-8601 UTC timestamps (`2026-12-25T10:00:00.000Z`);
  dates as `YYYY-MM-DD`.
- **Money as strings** (`"1250000.00"`) to avoid float rounding in JavaScript; the currency is
  given alongside.
- IDs are UUIDs. Human numbers (`BKG-2026-00042`) are separate fields.

## 2. Headers

| Header | Direction | Purpose |
| --- | --- | --- |
| Cookie `__Host-bld_at`, `__Host-bld_rt` | → | Auth (set by server, HttpOnly) |
| `X-Organization-Id` | → | Selected organization (verified server-side) on tenant routes |
| `X-Project-Id` | → (optional) | Project context hint for project-scoped lists; still verified |
| `X-CSRF-Token` | → | Required on POST/PUT/PATCH/DELETE |
| `Idempotency-Key` | → | Required on payment creation; supported on other creates |
| `X-Request-Id` | ← | Correlation id (also accepted inbound from the proxy) |

## 3. Response envelope

Success (single):
```json
{ "data": { "id": "…", "name": "Sunrise Heights" } }
```
Success (list):
```json
{ "data": [ … ], "meta": { "pageSize": 25, "nextCursor": "eyJ…", "hasMore": true } }
```
or with offset pagination: `"meta": { "page": 2, "pageSize": 25, "total": 312 }`.

Error:
```json
{
  "error": {
    "code": "VALIDATION_FAILED",
    "message": "Some fields are invalid.",
    "details": [ { "field": "carpetArea", "message": "Must be greater than 0" } ],
    "requestId": "01J…"
  }
}
```

| HTTP | `code` examples | When |
| --- | --- | --- |
| 400 | `BAD_REQUEST`, `ORGANIZATION_HEADER_REQUIRED` | Malformed request |
| 401 | `UNAUTHENTICATED`, `TOKEN_EXPIRED` | No/invalid session |
| 403 | `FORBIDDEN`, `CSRF_FAILED`, `EMAIL_NOT_VERIFIED`, `MFA_REQUIRED` | Authenticated but not allowed |
| 404 | `NOT_FOUND`, `ORGANIZATION_NOT_FOUND` | Missing **or belongs to another org** |
| 409 | `CONFLICT`, `UNIT_NOT_AVAILABLE`, `VERSION_CONFLICT`, `DUPLICATE` | State/uniqueness conflicts |
| 422 | `VALIDATION_FAILED`, `INVALID_STATE`, `BUSINESS_RULE_VIOLATION` | Semantically invalid |
| 429 | `RATE_LIMITED` | Throttled (with `Retry-After`) |
| 500 | `INTERNAL_ERROR` | Unexpected (no internals exposed) |

## 4. Lists: pagination, filtering, sorting, search

- `?pageSize=25&cursor=…` (keyset) or `?page=2&pageSize=25` (offset, small lists). Max pageSize 100.
- `?sort=-createdAt,name` with **whitelisted** sort fields per endpoint.
- Filters as explicit params: `?status=AVAILABLE&projectId=…&createdFrom=2026-01-01`. Multi-value:
  `?status=AVAILABLE,BLOCKED`.
- `?q=` free-text search (trigram), min 2 characters.

## 5. Actions on state machines

State changes are **explicit action endpoints**, not generic PATCHes of `status`:
`POST /bookings/{id}/confirm`, `/cancel`, `/transfer`; `POST /journal-entries/{id}/post`;
`POST /purchase-orders/{id}/approve`. Each one checks its own permission and state rules.

Optimistic concurrency: PATCH bodies include `version`; a mismatch → 409 `VERSION_CONFLICT`.

## 6. Implemented endpoints (Phase 2)

| Method & path | Auth | Permission | Notes |
| --- | --- | --- | --- |
| `GET /health/live`, `GET /health/ready` | – | – | Probes |
| `GET /me/organizations` | ✓ | – | ACTIVE memberships |
| `GET /me/organizations/{id}/context` | ✓ | membership | Organization, settings, my roles and permissions |
| `PUT /me/last-organization` | ✓ | membership | UI preference only |
| `POST /organizations` | ✓ | – | Creates org + settings + 13 system roles + Owner membership atomically |
| `GET /organization` | ✓ + org header | `org.settings.view` | |
| `PATCH /organization` | ✓ + org header | `org.settings.manage` | Slug immutable |
| `GET /organization/members` | ✓ + org header | `org.member.view` | Cursor pagination |
| `GET /organization/roles` | ✓ + org header | `org.role.view` | |
| `GET /permissions` | ✓ | – | Catalogue |

### Added in Phase 4

| Method & path | Auth | Permission | Notes |
| --- | --- | --- | --- |
| `GET /auth/csrf` | – | – | Issues the CSRF cookie; returns the token |
| `POST /auth/register` | – | – | Always `202` (no enumeration); optional `invitationToken` |
| `POST /auth/email/verify`, `POST /auth/email/resend` | – | – | Single-use link (24 h) |
| `POST /auth/login` | – | – | Sets `__Host-bld_at` / `__Host-bld_rt` (HttpOnly); 10 failures → 15-min lock |
| `POST /auth/refresh` | refresh cookie | – | Rotates; replay after 15 s revokes the session |
| `POST /auth/logout` | – | – | Revokes the session, clears cookies |
| `POST /auth/password/forgot`, `POST /auth/password/reset` | – | – | Reset signs out every device |
| `GET /me` | ✓ | – | Profile: `id`, `email`, `fullName`, `phone`, `emailVerified`, `mfaEnabled`, `lastOrganizationId`, `createdAt` |
| `PATCH /me` | ✓ | – | Own profile only: `{ fullName, phone? }` (`updateProfileSchema`; phone `""`/`null` clears, omitted = unchanged). Email cannot be changed; other fields are ignored. Returns the profile |
| `GET /me/sessions`, `DELETE /me/sessions/{id}`, `POST /me/sessions/revoke-others` | ✓ | – | Devices |
| `POST /me/password` | ✓ | – | Change password; other devices signed out |
| `GET /invitations/{token}` | – | – | Public preview (rate-limited) |
| `POST /invitations/{token}/accept` | ✓ verified email | – | Must match the invited email |
| `GET/POST /organization/invitations`, `DELETE /organization/invitations/{id}` | ✓ + org | `org.member.view` / `org.member.invite` | Escalation-guarded; plan member limit |
| `PATCH /organization/members/{id}` (status), `PUT …/{id}/roles`, `DELETE …/{id}` | ✓ + org | `org.member.manage` | No self-changes; only Owners change Owners; last Owner protected |

All POST/PUT/PATCH/DELETE requests need the `X-CSRF-Token` header matching the `bld_csrf` cookie.
`/auth/*` and `/invitations/*` are rate-limited per IP (20 per 15 minutes by default); all of `/api`
is limited to 300 requests per minute per IP. Counters live in Redis/Memurai when `REDIS_URL` is set.

Validation note: Yup's built-in `.uuid()` only accepts UUID versions 1–5. Always use
`uuidString()` from `@buildora/shared`, which accepts Buildora's UUIDv7 ids.

### Added in Phase 5

| Method & path | Auth | Permission | Notes |
| --- | --- | --- | --- |
| `POST /organization/roles` | ✓ + org | `org.role.manage` | Custom role; only permissions you hold; max 50 custom roles |
| `PUT /organization/roles/{id}` | ✓ + org | `org.role.manage` | Replace permissions (built-in: name fixed; Owner role: refused) |
| `DELETE /organization/roles/{id}` | ✓ + org | `org.role.manage` | Custom roles nobody holds |
| `GET /organization/audit-logs` | ✓ + org | `org.audit.view` | Newest first; `?action=&entityType=&actorMemberId=&cursor=&pageSize=` |
| `PUT /organization/security` | ✓ + org | `org.settings.manage` | `{ requireMfa }`; turning on needs your own MFA |
| `POST /auth/mfa/verify` | `bld_mfa` cookie | – | Second sign-in step: `{ code }` or `{ recoveryCode }` |
| `GET /me/mfa`, `POST /me/mfa/setup`, `POST /me/mfa/confirm` | ✓ | – | Enrolment; confirm returns 10 recovery codes once |
| `POST /me/mfa/disable`, `POST /me/mfa/recovery-codes` | ✓ | – | Need `{ password, code }` |

`POST /auth/login` now answers either the user, or `{ "mfaRequired": true }`. New error codes:
`MFA_REQUIRED` (403), `INVALID_MFA_CODE` (400), `MFA_CHALLENGE_EXPIRED` (400).

### Added in Phase 6.1 (projects & property inventory)

All are tenant routes (`X-Organization-Id`). "Scoped" means the permission may come from an
organization-wide role or a role granted for that project; records in projects you cannot see → 404.

| Method & path | Permission | Notes |
| --- | --- | --- |
| `GET /organization/projects` | scoped `project.view` | Only visible projects; `?q=&status=&includeArchived=`; unit counts per status |
| `POST /organization/projects` | `project.create` (org-wide) | Plan limit on active projects (Trial: 2) → 409 `PLAN_LIMIT_REACHED` |
| `GET/PUT /organization/projects/{id}` | scoped `project.view` / `project.edit` | PUT replaces the profile; needs `version` (409 `VERSION_CONFLICT`) |
| `POST /organization/projects/{id}/archive` | scoped `project.archive` | Refused while units are on hold/booked/sold; archived = read-only |
| `GET/POST /organization/projects/{id}/buildings` | scoped `property.view` / `property.create` | Creating a building creates its floors |
| `PUT/DELETE /organization/buildings/{id}` | scoped `property.edit` / `property.delete` | Floors can be added, never removed; only empty buildings can be deleted |
| `GET /organization/buildings/{id}/inventory` | scoped `property.view` | Compact list for the availability chart |
| `POST /organization/buildings/{id}/units/bulk` | scoped `property.create` | N units per floor over a floor range (max 2,000), all or nothing |
| `GET /organization/units?projectId=…` | scoped `property.view` | `&buildingId=&status=A,B&unitType=&q=&cursor=&pageSize≤100` |
| `POST /organization/units`, `GET/PUT/DELETE /organization/units/{id}` | scoped `property.create` / `view` / `edit` / `delete` | Reserved units (on hold/booked/sold) cannot be edited or deleted (422 `INVALID_STATE`) |
| `PUT /organization/units/{id}/pricing` | scoped `property.pricing.edit` | Base price, GST rate, internal floor price, extra charges (replaced as a set) |
| `POST /organization/units/{id}/status` | scoped `property.edit` (`property.block` for BLOCKED) | AVAILABLE / BLOCKED / NOT_FOR_SALE only |
| `PUT /organization/members/{id}/project-roles` | `org.member.manage` | `{ projectId, roleIds }` — roles inside one project; empty = remove access |

Money and areas are decimal strings (`"4500000.00"`); `listPrice` = base + charges (before GST).
`floorPrice` is `null` unless you hold `property.pricing.view`. Organization context now includes
`projectPermissions` (project id → extra permission keys).

### Added in Phase 6.2 (customers & CRM)

CRM permissions may be organization-wide or granted for one project. A lead belongs to the project
it is interested in (`projectId`, optional). `crm.lead.view_all` shows every lead in the projects
where it is held; `crm.lead.view_own` shows leads assigned to or created by you. Leads without a
project need the permission organization-wide. Invisible leads → 404; visible but not allowed → 403.
"Any of" guards let you in if you hold at least one of the keys somewhere; the service then checks
the lead's own project. All routes below are under `/organization`.

| Method & path | Permission | Notes |
| --- | --- | --- |
| `GET /crm/lead-sources` | any member | Active and inactive sources, ordered |
| `POST /crm/lead-sources`, `PUT /crm/lead-sources/{id}` | `crm.settings.manage` (org-wide) | Names unique ignoring case → 409 `CONFLICT`; sources are deactivated, never deleted |
| `GET /crm/leads` | any of `crm.lead.view_own` / `view_all` | Newest first; `?q=&status=A,B&projectId=&sourceId=&assignee=me\|unassigned\|{memberId}&followUp=overdue\|today\|upcoming\|none&cursor=&pageSize≤100`. "Today" uses the organization time zone |
| `GET /crm/leads/summary` | same | Pipeline counts per status, unassigned open leads, leads with overdue / due-today follow-ups, upcoming site visits (`?projectId=`) |
| `GET /crm/duplicates` | any of view_own / view_all / create | `?phone=&email=&excludeLeadId=`; phones compared in E.164 form. Matching leads you may open are listed; the others are only counted (`hiddenLeadCount`, no name, status or owner); customers only with `customer.view`. A warning, never a block |
| `POST /crm/leads` | scoped `crm.lead.create` | Assigning to someone else needs `crm.lead.assign`; default owner = creator |
| `GET/PUT /crm/leads/{id}` | view / scoped `crm.lead.edit` | PUT needs `version`; status and owner have their own endpoints |
| `POST /crm/leads/{id}/status` | scoped `crm.lead.edit` | `{ status, lostReason?, version }`. WON is never accepted (set by confirmed bookings in 6.3); WON leads are read-only (details, status, notes, follow-ups, visits). LOST cancels pending follow-ups and scheduled visits; LOST → LOST with a new reason updates the reason |
| `POST /crm/leads/{id}/assign` | scoped `crm.lead.assign` | `{ memberId \| null, version }` (`""` is rejected; only `null` unassigns); the new owner must be active and able to see the lead. The previous owner's pending follow-ups move to the new owner (to you when unassigning) |
| `DELETE /crm/leads/{id}` | scoped `crm.lead.delete` | Soft delete; converted leads cannot be deleted; pending follow-ups and scheduled site visits are cancelled |
| `POST /crm/leads/{id}/convert` | scoped `crm.lead.edit` + `customer.create` (new) or `customer.view` (existing) | `{ mode: 'new', customer: {…} }` or `{ mode: 'existing', customerId }` + `version`. Status is unchanged |
| `GET/POST /crm/leads/{id}/activities` | view / scoped `crm.lead.edit` | Timeline (opaque cursor). Logging a call, email, WhatsApp or meeting on a NEW lead moves it to CONTACTED |
| `DELETE /crm/leads/{id}/activities/{activityId}` | scoped `crm.lead.edit` | Only your own manual entries, within 24 hours |
| `GET/POST /crm/leads/{id}/follow-ups` | view / scoped `crm.lead.edit` | Pending first; another assignee needs `crm.lead.assign` |
| `POST /crm/follow-ups/{id}/complete` | scoped `crm.lead.edit` | `{ status: DONE \| CANCELLED, outcome? }` |
| `GET /crm/follow-ups` | any of view_own / view_all | `?scope=mine\|all&status=&due=overdue\|today\|upcoming&cursor=` (due-date order, opaque cursor) |
| `GET/POST /crm/leads/{id}/site-visits` | view / scoped `crm.site_visit.manage` | Scheduling moves NEW/CONTACTED/QUALIFIED leads to SITE_VISIT_SCHEDULED |
| `PUT /crm/site-visits/{id}` | scoped `crm.site_visit.manage` | `{ status, scheduledAt?, feedback?, version }`; needs the permission in the VISITED project too; COMPLETED moves the lead to SITE_VISIT_DONE |
| `GET /crm/site-visits` | any of view_own / view_all | `?projectId=&status=&upcoming=true&cursor=` (visit-time order; "upcoming" starts at the beginning of today) |
| `GET /crm/assignable-members` | scoped `crm.lead.assign` | Active members who can see leads (`?projectId=` for one project) |
| `GET /customers` | `customer.view` | Newest first; `?q=` (name, code, email; phone numbers in any format) `&kycStatus=&includeArchived=&cursor=` |
| `GET /customers/duplicates` | `customer.view` | `?phone=&email=&excludeCustomerId=` → `{ data: [...] }` |
| `POST /customers` | `customer.create` | Code `CUS-00001`, gapless per organization |
| `GET/PUT /customers/{id}` | `customer.view` / `customer.edit` | GET includes masked KYC and linked leads; PUT needs `version`; archived customers are read-only |
| `POST /customers/{id}/archive` | `customer.edit` | |
| `GET/PUT /customers/{id}/kyc` | `customer.view` / `customer.edit` | Masked values only. PUT `{ pan?, aadhaar?, version? }`: omitted = keep, `null` = remove; only the last 4 Aadhaar digits are stored; any change sends KYC back to PENDING |
| `POST /customers/{id}/kyc/decision` | `customer.edit` + `customer.kyc.view` | `{ decision: VERIFIED \| REJECTED, reason?, version }`; `verifiedBy`/`verifiedAt` record who decided and when (also for rejections) |
| `POST /customers/{id}/kyc/reveal` | `customer.view` + `customer.kyc.view` | Full PAN; audited (`customer.kyc_revealed`) |

All customer responses carry `Cache-Control: no-store`. Validation errors never echo the submitted
value. `INVALID_STATE` is 422.

### Added in Phase 6.3 (payment plans & bookings)

Booking permissions may be organization-wide or granted for one project. A booking belongs to its
unit's project, read from the database (never from the request). Members who cannot view bookings
in that project get 404; those who can but lack the action get 403. Money travels as strings
(`"4500000.00"`). All routes below are under `/organization`.

| Method & path | Permission | Notes |
| --- | --- | --- |
| `GET /payment-plans` | any of `payment_plan.manage` / `booking.view` / `booking.confirm` | `?projectId=` (plans usable there: its own + organization-wide) `&includeInactive=` |
| `GET /payment-plans/{id}` | same | Includes instalments and `bookingCount` |
| `POST /payment-plans` | scoped `payment_plan.manage` | `{ name, description?, projectId \| null, isActive, milestones: [{ label, percentage, trigger: ON_BOOKING \| DAYS_AFTER_BOOKING \| ON_STAGE, daysAfter? }] }`. Percentages (up to 4 decimals) must total exactly 100; names unique ignoring case. Organization-wide plans need the permission organization-wide |
| `PUT /payment-plans/{id}` | scoped `payment_plan.manage` | Same body + `version`. Replaces the instalments; bookings keep their own copy of the schedule. Plans are deactivated, never deleted |
| `GET /bookings` | scoped `booking.view` | Newest first; `?projectId=&status=A,B&customerId=&unitId=&q=` (booking number, customer name/code, unit number) `&cursor=&pageSize≤100` |
| `GET /bookings/{id}` | scoped `booking.view` | Price lines, co-applicants, schedule, status history, cancellation. The lead is named only for members who can see CRM leads |
| `POST /bookings` | scoped `booking.hold` + `customer.view` | Hold: `{ unitId, customerId, leadId?, salesMemberId?, notes? }`. The unit must be AVAILABLE (else 409 `UNIT_NOT_AVAILABLE`); the hold lasts `reservation_hold_minutes` (default 24 h). `leadId` must be a lead converted to this customer. Number `BKG-00001`, gapless |
| `POST /bookings/{id}/release` | scoped `booking.hold` | `{ reason?, version }`: ON_HOLD → CANCELLED, unit AVAILABLE |
| `GET /bookings/{id}/quote` | scoped `booking.confirm` | `?paymentPlanId=&discountAmount=`: price lines, GST, agreement value, schedule preview (dates from today) and `approvalReasons`. Writes nothing |
| `POST /bookings/{id}/confirm` | scoped `booking.confirm` + `customer.view` | `{ paymentPlanId, discountAmount, discountReason?, bookingAmount?, bookingAmountReference?, coApplicants: [{ customerId, relation? }] (≤4), channelPartnerName?, version }`. Freezes the price, copies the schedule. No approval needed → CONFIRMED (unit BOOKED, lead WON); otherwise PENDING_APPROVAL. Expired hold → 409 `HOLD_EXPIRED` |
| `POST /bookings/{id}/decision` | scoped `booking.approve` (+ `booking.discount.approve` for a discount or a price below the unit's minimum) | `{ decision: APPROVED \| REJECTED, reason?, version }`. Someone other than the requester must decide; rejection needs a reason and frees the unit |
| `POST /bookings/{id}/agreement` | scoped `booking.confirm` | `{ agreementDate, agreementNumber?, version }`: CONFIRMED → AGREEMENT_SIGNED. Date not in the future |
| `POST /bookings/{id}/registration` | scoped `booking.confirm` | `{ registrationDate, registrationNumber?, version }`: AGREEMENT_SIGNED → REGISTERED, unit SOLD. Not before the agreement date, not in the future |
| `POST /bookings/{id}/cancel` | scoped `booking.cancel` (`booking.cancel_registered` for REGISTERED) | `{ reason, deductionAmount, version }`. Records amount paid, deduction (≤ paid) and refund; unit AVAILABLE, unpaid instalments cancelled, lead back to NEGOTIATION. Refund payments arrive in 6.4 |
| `POST /bookings/{id}/transfer` | scoped `booking.transfer` + `customer.view` | `{ customerId, transferFee, reason?, version }`. The booking closes as TRANSFERRED; returns the successor booking for the new owner (same unit, price and open instalments) |

Error codes added: `UNIT_NOT_AVAILABLE` (409: blocked, not for sale, or already held/booked) and
`HOLD_EXPIRED` (409: hold again). Two people holding the same unit at once: one wins, the other gets
`UNIT_NOT_AVAILABLE`. A unit with booking history cannot be deleted; a customer with live bookings
cannot be archived (`INVALID_STATE`).

### Added in Phase 6.4 (finance: demands, payments, ledger)

> Status: as built. Bookings call finance in the same transaction: `POST /bookings/{id}/cancel`
> settles the money (open demands cancelled; every cleared payment, applied to a demand or not, counts
> as paid; the refund is recorded as payable) and is refused while cheques await clearance;
> `POST /bookings/{id}/transfer` is refused while open demands or uncleared cheques exist.

Demands and payments belong to a booking's project: routes use project-scoped guards and the service
checks the project read from the booking (invisible → 404, visible but not allowed → 403). The ledger
(accounts, journals, fiscal years, reports) is organization-wide. Money travels as strings. All
routes are under `/organization/finance`.

**Receivables**

| Method & path | Permission | Notes |
| --- | --- | --- |
| `GET /finance/invoices` | scoped `finance.invoice.view` | `?projectId=&bookingId=&customerId=&status=A,B&overdue=true&q=&cursor=&pageSize≤100`; newest first |
| `POST /finance/invoices` | scoped `finance.invoice.create` | `{ bookingId, scheduleItemIds[], dueDate, notes? }` → DRAFT demand for instalments not yet demanded (sold bookings only) |
| `GET /finance/invoices/{id}` | scoped `finance.invoice.view` | Items, allocations, totals |
| `POST /finance/invoices/{id}/issue` | scoped `finance.invoice.issue` | `{ issueDate?, version }`: DRAFT → ISSUED, number `DN-00001` (gapless), instalments DEMANDED, ledger posting |
| `POST /finance/invoices/{id}/cancel` | scoped `finance.invoice.cancel` | `{ reason, version }`. Only without active allocations; an issued demand's posting is reversed |
| `GET /finance/payments` | scoped `finance.payment.view` | `?projectId=&bookingId=&customerId=&status=&mode=&from=&to=&q=` |
| `POST /finance/payments` | scoped `finance.payment.record` | **Header `Idempotency-Key: <uuid>` required.** `{ bookingId, amount, mode, referenceNumber?, bankName?, paymentDate, depositAccountId, cleared?, allocations?: [{ invoiceId, amount }], notes? }`. Cheques start RECORDED; other modes default to CLEARED. No `allocations` = oldest due demand first; the rest stays unallocated. Same key + same request → the original payment (200); same key, different request → 409 |
| `GET /finance/payments/{id}` | scoped `finance.payment.view` | Allocations, receipt |
| `POST /finance/payments/{id}/clear` | scoped `finance.payment.record` | `{ clearedDate, version }`: RECORDED → CLEARED; receipt `RCT-00001` + posting |
| `POST /finance/payments/{id}/bounce` | scoped `finance.payment.record` | `{ bouncedDate, reason, version }`: allocations reversed, demands reopened; a cleared payment's posting is reversed |
| `POST /finance/payments/{id}/reverse` | scoped `finance.payment.reverse` | `{ reason, version }`: CLEARED → REVERSED. **Four-eyes:** not the member who recorded it. Reversing journal entry |
| `GET /finance/bookings/{id}/statement` | scoped `finance.invoice.view`, `finance.payment.view` or `booking.view` | Agreement value, demanded, received, unallocated, outstanding, overdue, balance to collect, demands and payments |
| `GET /finance/deposit-accounts` | scoped `finance.payment.record` | Active bank/cash accounts money can be received into |

**Ledger**

| Method & path | Permission | Notes |
| --- | --- | --- |
| `GET /finance/accounts` | `finance.journal.view` or `finance.account.manage` | Chart of accounts (system accounts created automatically) |
| `POST /finance/accounts`, `PUT /finance/accounts/{id}` | `finance.account.manage` | `{ code, name, type, parentId?, isDepositAccount, isActive }` (+ `version`). Codes unique; system accounts can be renamed, never deactivated |
| `GET /finance/fiscal-years` | `finance.journal.view` | Years are created on demand from `fiscal_year_start_month` |
| `POST /finance/fiscal-years/{id}/close` | `finance.period.close` | Nothing can be posted into a closed year |
| `GET /finance/journals` | `finance.journal.view` | `?status=&sourceType=&from=&to=&accountId=&q=&cursor=` |
| `GET /finance/journals/{id}` | `finance.journal.view` | Lines with account and sub-ledger tags |
| `POST /finance/journals`, `PUT /finance/journals/{id}` | `finance.journal.create` | Manual DRAFT `{ entryDate, narration, lines: [{ accountId, debit, credit, description?, projectId?, customerId?, bookingId? }] }` (+ `version`); at least 2 one-sided lines, debits = credits |
| `POST /finance/journals/{id}/post` | `finance.journal.post` | `{ version }`. **Four-eyes:** not the member who created the draft. Number `JV-000001` |
| `POST /finance/journals/{id}/reverse` | `finance.journal.reverse` | `{ entryDate?, reason, version }`: mirror entry posted, original REVERSED |
| `GET /finance/reports/trial-balance` | `finance.report.view` or `finance.journal.view` | `?asOf=&projectId=` |
| `GET /finance/reports/ledger` | `finance.report.view` or `finance.journal.view` | `?accountId=&from=&to=&projectId=`: opening balance, rows with running balance, closing balance |

Payment proof photos are attachments of the payment (Phase 6.5, below).

### Added in Phase 6.5 (files, letterhead and PDF documents)

Files are private. Upload in three steps: ask for a ticket, send the bytes, ask the server to check
them. The file only becomes `AVAILABLE` after the server has checked size, file signature (magic
bytes) and the scanner verdict; otherwise it is `REJECTED` with a reason (422).

| Endpoint | Permission | Notes |
| --- | --- | --- |
| `POST /documents/upload-url` | `finance.payment.record` (payment proofs, in the payment's project) or `org.settings.manage` (logo) | `{ category: PAYMENT_PROOF \| ORGANIZATION_LOGO, entityId (payment id; null for the logo), fileName, contentType, sizeBytes }` → ticket `{ documentId, method, url, (fields), expiresAt }`. Proofs: PDF/JPEG/PNG/WebP up to 10 MB, 10 per payment. Logo: JPEG/PNG up to 2 MB. The ticket accepts bytes for 5 minutes |
| `PUT /documents/{id}/content` | as above | **Local driver only** (`method: api-put`): the raw bytes with `Content-Type` = the declared type, exactly the declared size (413 if larger). Only the uploader. In production (`method: s3-post`) the browser POSTs `fields` + `file` straight to S3 instead |
| `POST /documents/{id}/complete` | as above | Verifies and returns the `DocumentDto` (`AVAILABLE`), or 422 with the reason. Only the uploader. A new logo replaces the previous one |
| `GET /documents?entityType=&entityId=&category=` | `finance.payment.view` or `org.settings.view` (of the record) | `AVAILABLE` files of one record, newest first |
| `GET /documents/{id}/download-url?inline=` | as above | `{ url, expiresAt }`: a 5-minute signed link. `inline=true` is honoured for images only (logo preview); everything else downloads as an attachment |
| `DELETE /documents/{id}` | the record's manage permission | Soft delete; links issued earlier stop working at once |
| `GET /api/v1/files/{token}` (no session) | the HMAC token | Local driver's signed links. The row is re-read inside the token's organization: deleted or replaced files are never served. `nosniff`, `CSP: sandbox`, `no-store` |
| `GET /profile` | `org.settings.view` | Letterhead and bank details (+ the current logo). `version` 0 until first saved |
| `PUT /profile` | `org.settings.manage` | All fields + `version` (409 `VERSION_CONFLICT` when stale). PIN, phone, email, IFSC (upper-cased), account number (6–20 digits) validated. Audited |
| `GET /finance/payments/{id}/receipt.pdf` | `finance.payment.view` (payment's project) | The first copy ever is the ORIGINAL, every later one says DUPLICATE (file `RCT-00001-duplicate.pdf`). Every copy is logged (`receipt_prints`) and audited. 422 when the payment has no receipt yet (cheque not cleared). Bounced/reversed payments print marked VOID |
| `POST /finance/payments/{id}/receipt/email` | `finance.receipt.issue` | `{ to? }` (default: the customer's email; 422 on `to` when there is none). 204. Not for bounced or reversed payments. The audit log records whose address it was, never the address |
| `GET /finance/invoices/{id}/demand-letter.pdf` | `finance.invoice.view` | Issued, partly paid or paid demands (422 for drafts and cancelled ones). Includes the bank details |
| `GET /bookings/{id}/allotment-letter.pdf` | `booking.view` | Sold bookings (confirmed, agreement signed, registered) |
| `GET /bookings/{id}/booking-form.pdf` | `booking.view` | Any booking except expired or released holds |

PDFs are built on request from the records (always regenerable, never stored) and answered with
`Content-Disposition: attachment` and `Cache-Control: private, no-store`. Customer phone, email and
address appear on them only for members holding `customer.view`; the booking form leaves blank
lines otherwise. Errors are the usual JSON envelope.

### Added in Phase 6.6 (dashboard and sample data)

| Endpoint | Permission | Notes |
| --- | --- | --- |
| `GET /organization/dashboard` | any active member | `DashboardSummaryDto`: `projects` (`project.view`), `units` with a per-project breakdown (`property.view`), `sales` — bookings and agreement value this month, six-month series, holds expiring within 24 h (`booking.view`), `collections` — cleared payments this month and per month (`finance.payment.view`), `receivables` — outstanding and overdue dues, five oldest overdue demands (`finance.invoice.view`), `crm` — open leads, new this month, my pending follow-ups due within 7 days (`crm.lead.view_all`/`view_own`, same visibility as the lead list). A section is `null` when the member lacks that permission everywhere; otherwise it covers only the projects where they hold it. Months use the organization's time zone. Sales count bookings confirmed in the month that are still sold (a later cancellation removes it); collections count payments still `CLEARED` by cleared date |
| `POST /organizations/sample` (authenticated, no organization header) | verified email | Creates the user's sample organization (201) or returns the one they already have open (200), as a `MyOrganizationDto` with `isSample: true`. Generation takes a few seconds; a second request while it runs gets 409. Strict rate limit. If generation fails the half-made organization is closed |
| `POST /organization/sample/close` | `org.settings.manage` | 204. Closes the current organization if it is a sample (status `CLOSED`: hidden from the workspace list, every request answers `ORGANIZATION_INACTIVE`). 422 `INVALID_STATE` for a real organization. Audited |

`OrganizationDto` and `MyOrganizationDto` carry `isSample`. Audit actions:
`organization.sample_created`, `organization.sample_closed`.

### Added after Phase 6.6 (View as another member)

| Endpoint | Permission | Notes |
| --- | --- | --- |
| `POST /organization/impersonation` | `org.member.impersonate` (Owner only) + MFA on the account | Body `{ memberId }`. 201 `{ data: ImpersonationDto }`. Starts a read-only session of at most 30 minutes, bound to the caller's sign-in session; an open session of this owner is ended first (`REPLACED`). Refused: no MFA (`MFA_REQUIRED`), yourself or an inactive member (422 `INVALID_STATE`), another Owner (403), a member of another organization (404). The member gets an email. Audited `member.impersonation_started` |
| `DELETE /organization/impersonation` | any active member | 204. Ends the caller's open session (`STOPPED`). Audited `member.impersonation_ended` as the owner |

While a session is open, every tenant request of that owner (same sign-in session, same
organization) runs with the member's roles, permissions and project scopes, and every unsafe
request except `DELETE /organization/impersonation` answers 403 `IMPERSONATION_READ_ONLY`.
`GET /me/organizations/:id/context` then returns the member's context with
`impersonation: { id, actorMemberId, actorName, targetMemberId, targetName, startedAt, expiresAt }`
(otherwise `null`). Expired sessions, and sessions whose member was suspended or became an Owner,
end on the next request (`EXPIRED` / `MEMBER_UNAVAILABLE`, system audit).

### Added in Phase 7.1 (vendors & contractors)

One list of businesses the organization pays: each vendor is a supplier, a contractor or both
(`isSupplier`, `isContractor`). Vendors belong to the organization (no project). `vendor.*`
permissions cover suppliers, `contractor.*` cover contractors: you see a vendor when you hold the
view permission of at least one of its kinds, and you change it only when you hold the manage
permission of **every** kind it has (before and after the change). Invisible vendors → 404. All
routes are under `/organization` and answer `Cache-Control: no-store`.

| Method & path | Permission | Notes |
| --- | --- | --- |
| `GET /vendors` | any of `vendor.view` / `contractor.view` | Newest first; `?q=&kind=SUPPLIER\|CONTRACTOR&bankPending=true&includeArchived=true&cursor=&pageSize≤100`. `q` matches name, code, registered name, GSTIN, contact person and trade. Each row carries the active bank account (masked) and `bankChangePending` |
| `POST /vendors` | any of `vendor.manage` / `contractor.manage` (+ the one for each kind chosen) | 201 `VendorDto`; code `VEN-00001` (gapless). GSTIN and PAN are upper-cased and format-checked. One **active** vendor per GSTIN → 409 `CONFLICT` (the other vendor is named only if you may see it) |
| `GET /vendors/{id}` | view of one of its kinds | `VendorDetailDto`: details + every bank account, newest first (masked) |
| `PUT /vendors/{id}` | manage of every kind | Full replacement with `version` → 409 `VERSION_CONFLICT`. Archived → 422 `INVALID_STATE` |
| `POST /vendors/{id}/archive` | manage of every kind | 204. Read-only afterwards, hidden from lists, GSTIN free again; a waiting bank change is withdrawn |
| `POST /vendors/{id}/bank-accounts` | manage of every kind | Body `{ accountHolderName, bankName, branch?, ifsc, accountNumber }` (9–18 digits, spaces allowed). 201, status `PENDING`. One waiting change per vendor, and the active account cannot be entered again → 422 `INVALID_STATE`. Validation errors never repeat the number |
| `POST /vendors/{id}/bank-accounts/{bankId}/decision` | `vendor.bank.approve` | Body `{ decision: APPROVE\|REJECT, reason (required to reject), version }`. **Someone other than the person who entered it** (403, also a database CHECK). Approving makes it `ACTIVE` and the previous one `REPLACED` |
| `POST /vendors/{id}/bank-accounts/{bankId}/cancel` | manage of every kind | Body `{ version }`. Withdraws a waiting change (`CANCELLED`) |
| `POST /vendors/{id}/bank-accounts/{bankId}/reveal` | `vendor.bank.approve` | `{ accountNumber }`, `no-store`; writes `vendor.bank_revealed` |

Bank accounts are masked (`XXXXXX1234`) in every other response. Audit actions: `vendor.created`,
`vendor.updated`, `vendor.archived`, `vendor.bank_change_requested`, `vendor.bank_change_approved`,
`vendor.bank_change_rejected`, `vendor.bank_change_withdrawn`, `vendor.bank_revealed` (contact
details redacted; account numbers never recorded).

### Added in Phase 7.2 (materials inventory)

Items, warehouses and a stock ledger, under `/organization/stock`. Every permission is
organization-wide; `inventory.view` reads everything. Quantities are strings with 3 decimals, rates 4,
money 2. Valuation: weighted average cost per warehouse.

| Method & path | Permission | Notes |
| --- | --- | --- |
| `GET /stock/items` | `inventory.view` | Newest first; `?q=&lowStock=true&includeArchived=true&cursor=&pageSize≤100`. Each item carries `totalQuantity`, `totalValue` (all warehouses) and `lowStock` (total ≤ reorder level) |
| `POST /stock/items` | `inventory.item.manage` | Body `{ name, unit, category?, reorderLevel?, description? }`; 201, code `ITM-00001` (gapless). One active item per name (case ignored) → 409 `CONFLICT` on `name` |
| `GET /stock/items/{id}` | `inventory.view` | `InventoryItemDto` |
| `PUT /stock/items/{id}` | `inventory.item.manage` | Full replacement with `version`. The unit cannot change once stock has moved → 422 on `unit` |
| `POST /stock/items/{id}/archive` | `inventory.item.manage` | 204. Only with no stock anywhere and no adjustment waiting → else 422 `INVALID_STATE` |
| `GET /stock/warehouses` | `inventory.view` | All warehouses with `stockValue`; `?includeArchived=true` |
| `POST /stock/warehouses` | `inventory.warehouse.manage` | Body `{ code, name, projectId?, address? }`. `code` is upper-cased, unique per organization (409). With `projectId` it is a **site store** that issues only to that project |
| `PUT /stock/warehouses/{id}` | `inventory.warehouse.manage` | With `version`; the project changes only while the store is empty |
| `POST /stock/warehouses/{id}/archive` | `inventory.warehouse.manage` | 204. Only when empty and no adjustment waiting |
| `GET /stock/balances` | `inventory.view` | `?warehouseId=&q=&includeEmpty=true`: quantity, value and average cost per (warehouse, item); at most 1,000 rows |
| `GET /stock/ledger` | `inventory.view` | `?itemId=(required)&warehouseId=&cursor=&pageSize≤100`: every movement of the item, newest first, signed quantity/value and the warehouse balance after it |
| `GET /stock/consumption` | `inventory.view` | `?projectId=`: issued, returned and net quantity and net value per item |
| `GET /stock/documents` | `inventory.view` | Movements, newest first; `?type=&status=&warehouseId=(from or to)&projectId=&cursor=&pageSize` |
| `GET /stock/documents/{id}` | `inventory.view` | With lines and the value each line moved |
| `POST /stock/issues` | `inventory.stock.issue` | `{ warehouseId, projectId, documentDate, notes?, lines: [{ itemId, quantity }] }` (1–50 lines, each item once). Posted at once, `ISS-00001` |
| `POST /stock/returns` | `inventory.stock.issue` | Same body. At most what the project received from that warehouse, net of earlier returns; valued at what the project was charged. `RET-00001` |
| `POST /stock/transfers` | `inventory.stock.transfer` | `{ warehouseId, toWarehouseId, documentDate, notes?, lines }`. Out and in together at the same value. `TRF-00001` |
| `POST /stock/adjustments` | `inventory.stock.adjust` | `{ warehouseId, reason: OPENING_STOCK\|PHYSICAL_COUNT\|DAMAGE\|OTHER, documentDate, notes (required for OTHER), lines: [{ itemId, quantity, direction: IN\|OUT, unitCost (IN only) }] }`. Waits (`PENDING_APPROVAL`), stock unchanged. `ADJ-00001` |
| `POST /stock/documents/{id}/withdraw` | `inventory.stock.adjust` | `{ version }`; only the requester, only while waiting (also cancels its approval request) |

Adjustments are decided through the approvals engine since Phase 7.3 (`POST /approvals/{id}/decision`,
below); the 7.2 route `POST /stock/documents/{id}/decision` was removed. `GET /stock/documents/{id}`
carries `approval` (the latest request, with its steps and `canAct`) for adjustments. Approving the
last step posts the adjustment: IN at the entered rate, OUT at the current average cost.

Rules for every movement: active warehouses, items and project of this organization (422 with the
field); the date is not in the future (organization time zone); stock never goes negative → 409
**`INSUFFICIENT_STOCK`** (new error code) with the line (`lines[0].quantity`) and nothing written;
document numbers stay gapless after a failure. Posted documents and ledger rows never change: a
mistake is corrected with a return, a transfer back or an adjustment. Audit actions:
`inventory_item.created|updated|archived`, `warehouse.created|updated|archived`, `stock.issued`,
`stock.returned`, `stock.transferred`, `stock.adjustment_requested|approved|rejected|withdrawn`.

### Added in Phase 7.3 (approvals engine)

One engine for documents that need approval: stock adjustments now, purchase requests and orders
in 7.4, vendor bills in 7.5. A document sent for approval gets an **approval request**; its steps
come from the matching **approval rule** (copied, so editing a rule never changes a request already
waiting). Without a rule there is one step: anyone with the type's approve permission
(`inventory.adjust.approve`, `procurement.request.approve`, `procurement.po.approve`; from 7.5
`finance.bill.approve`, `finance.vendor_payment.approve`, `finance.expense.approve`).

| Method & path | Permission | Notes |
| --- | --- | --- |
| `GET /approvals` | any member | `?scope=mine` (default: waiting for me now), `requested` (I sent), `all` (needs `org.settings.manage`, else 403); `&entityType=&status=&cursor=&pageSize`. Newest first |
| `GET /approvals/count` | any member | `{ waitingForMe }` |
| `GET /approvals/{id}` | any member | Only the requester, people who acted, possible approvers and settings managers see it; others 404 |
| `POST /approvals/{id}/decision` | `approval.act` (organization-wide or in the request's project) | `{ decision: APPROVE\|REJECT, comment (required to reject), version }`. Only for the **current step**, by someone who holds its role (organization-wide or for the document's project) or, on a default step, the permission. Never the requester; one person decides at most one step (403; also database triggers). Stale `version` → 409; already decided → 422. Rejecting ends the request and the document; approving the last step completes the document |
| `GET /approval-rules` | `org.settings.view` | `?entityType=&includeArchived=true` |
| `POST /approval-rules` | `org.settings.manage` | `{ name, entityType, minAmount (default 0), projectId (null = all projects), steps: [{ roleId }] (1–5, in order) }`. One active rule per (type, project, amount) → 409; a role or project not of this organization → 422 |
| `PUT /approval-rules/{id}` | `org.settings.manage` | Full replacement with `version`; steps are replaced as a whole |
| `POST /approval-rules/{id}/archive` | `org.settings.manage` | 204; new documents stop using it |

Which rule applies: rules of the document's type whose amount is at most the document's value; a
rule for the document's project beats an all-projects rule; then the highest amount. Stock
adjustments are valued for this at IN quantity × rate plus OUT quantity × current average cost.
Deleting a custom role that a rule or a past request uses → 409 `CONFLICT`. Audit actions:
`approval_rule.created|updated|archived`, `approval.requested`, `approval.step_approved`,
`approval.approved`, `approval.rejected`, `approval.cancelled`.

### Added in Phase 7.4 (purchasing)

Under `/organization/procurement`. Purchase requests follow their project: the route lets in anyone
holding the key in some project; the service checks the request's own project (requesters always
see their own; others without access get 404). Quotations, orders and receipts are organization-wide.

| Method & path | Permission | Notes |
| --- | --- | --- |
| `GET /procurement/requests` | any of `procurement.request.view|request.create|quotation.manage|po.view|po.create` (scoped) | `?status=&q=(number)&cursor=&pageSize`; only requests the member may see, newest first |
| `GET /procurement/requests/{id}` | same | Lines with `orderedQuantity`/`receivedQuantity`, `approval`, and its orders |
| `POST /procurement/requests` | scoped `procurement.request.create` (in the request's project) | `{ warehouseId, projectId?, neededBy?, notes?, lines: [{ itemId, quantity, estimatedRate? }] }` (1–50, each item once). A site store forces its project (another one → 422 `projectId`). Opens an approval request; `PR-00001` |
| `POST /procurement/requests/{id}/withdraw` | scoped `procurement.request.create` | `{ version }`; only the requester, only while waiting |
| `POST /procurement/requests/{id}/close` | scoped any of `procurement.request.approve|po.create` | `{ reason, version }`; approved requests only |
| `GET /procurement/requests/{id}/quotations` | as for the request | All quotations, cancelled ones included |
| `POST /procurement/requests/{id}/quotations` | `procurement.quotation.manage` (+ `vendor.view`) | `{ vendorId, vendorReference?, quotationDate, validUntil?, deliveryDays?, notes?, lines: [{ requestLineId, rate, gstRate: 0|5|12|18|28 }] }`. Approved requests only; an active supplier; quantity = the requested one. `QT-00001` |
| `POST /procurement/quotations/{id}/cancel` | `procurement.quotation.manage` | `{ version }`; only while not ordered from |
| `GET /procurement/orders` | `procurement.po.view` | `?status=&vendorId=&q=&cursor=&pageSize` |
| `GET /procurement/orders/{id}` | `procurement.po.view` | Lines with received/rejected quantities, `approval`, `receipts` |
| `POST /procurement/orders` | `procurement.po.create` (+ `vendor.view`) | `{ requestId, quotationId?, vendorId, expectedDate?, paymentTerms?, notes?, lines: [{ requestLineId, quantity, rate, gstRate }] }`. From a quotation: same supplier, quoted items only. Quantity ≤ still to order (422 on the line). Opens an approval request with the total; `PO-00001` |
| `POST /procurement/orders/{id}/withdraw` | `procurement.po.create` | `{ version }`; only its author, only while waiting |
| `POST /procurement/orders/{id}/issue` | `procurement.po.create` | `{ version }`; marks an approved order as sent, once |
| `POST /procurement/orders/{id}/cancel` | `procurement.po.cancel` | `{ reason, version }`; approved orders with nothing received |
| `POST /procurement/orders/{id}/close` | `procurement.po.cancel` | `{ reason, version }`; partly received orders |
| `POST /procurement/orders/{id}/receipts` | `procurement.grn.create` | `{ documentDate, deliveryNote?, notes?, lines: [{ orderLineId, quantity (≥ 0, accepted), rejectedQuantity? }] }`; each line accepts or rejects something. Accepted ≤ still due; posts a `RECEIPT` stock document (`GRN-00001`) at the order rate. Returns the order |
| `GET /procurement/orders/{id}/purchase-order.pdf` | `procurement.po.view` | Approved, received or closed orders (else 422 `INVALID_STATE`) |

Wrong state (not approved, already sent, goods arrived …) → 422 `INVALID_STATE`; stale `version` →
409. Purchase requests and orders are decided through `POST /approvals/{id}/decision` (default steps
`procurement.request.approve` / `procurement.po.approve`, in the document's project). Stock
documents now carry `purchaseOrder { id, poNumber, vendor }`, `deliveryNote` and, per line,
`rejectedQuantity`. Audit actions: `purchase_request.created|approved|rejected|withdrawn|closed`,
`quotation.recorded|cancelled`, `purchase_order.created|approved|rejected|withdrawn|issued|cancelled|closed`,
`goods.received`.

### Added in Phase 7.5 (payables & expenses)

Under `/organization/payables`; all organization-wide. Every amount is posted to the general
ledger through `postEntry` (system accounts are created on first use: Materials inventory 1400,
GST input credit 1500, Vendors payable 2400, TDS payable 2500, Staff reimbursements payable 2600,
Travel 5200, Site expenses 5300, Purchase price variance 5400).

| Method & path | Permission | Notes |
| --- | --- | --- |
| `GET /payables/bills` | `finance.bill.view` | `?status=(a status, or PAYABLE = posted with something left to pay)&vendorId=&purchaseOrderId=&q=(bill or supplier invoice number)&cursor=&pageSize`. Each bill has `payableAmount` (total − TDS), `paidAmount` and `outstandingAmount` (payable − paid − held by payments not yet paid) |
| `GET /payables/bills/{id}` | `finance.bill.view` | Lines (with the order's rate and GST), `approvalReason`, `approval`, `journal`, `payments` |
| `POST /payables/bills` | `finance.bill.create` | Bill against a purchase order (three-way match): `{ purchaseOrderId, supplierInvoiceNumber, invoiceDate, dueDate?, tdsSection?, tdsRate (0–30, with a section), notes?, lines: [{ orderLineId, quantity, rate, gstRate }] }`. The order must be approved (or received/closed). Quantity ≤ accepted − already billed (422 on the line). At the order's rate and GST it is **posted at once** (Dr Materials inventory, Dr GST input, Cr Vendors payable, Cr TDS payable); a different rate or GST opens an approval request and the difference posts to Purchase price variance when approved. The same supplier invoice number twice for one vendor → 422 `supplierInvoiceNumber`. `BILL-00001` |
| `POST /payables/bills/direct` | `finance.bill.create` (+ `vendor.view`) | Bill without an order: `{ vendorId, projectId?, supplierInvoiceNumber, invoiceDate, dueDate?, tdsSection?, tdsRate, notes?, lines: [{ description, accountId (active EXPENSE account), amount, gstRate }] }`. Always opens an approval request |
| `POST /payables/bills/{id}/withdraw` | `finance.bill.create` | `{ version }`; only its author, only while waiting |
| `POST /payables/bills/{id}/cancel` | `finance.bill.cancel` | `{ reason, version }`; an unpaid posted bill that no payment holds. Posts a reversing entry; what it billed can be billed again |
| `GET /payables/payments` | `finance.vendor_payment.view` | `?status=&vendorId=&q=(payment number)&cursor=&pageSize` |
| `GET /payables/payments/{id}` | `finance.vendor_payment.view` | Allocations, `approval`, the vendor's bank account masked (bank, IFSC, last 4) |
| `POST /payables/payments` | `finance.vendor_payment.create` | **`Idempotency-Key` header required.** `{ vendorId, mode, paidFromAccountId (active deposit account), notes?, allocations: [{ billId, amount }] }` (1–50 bills of this vendor, each once, each ≤ its outstanding amount). NEFT/RTGS/IMPS need the vendor's ACTIVE bank account (422 `mode`). Opens an approval request; `VPAY-00001`. The same key again returns the first payment (200); with a different body → 409 `CONFLICT` |
| `POST /payables/payments/{id}/withdraw` | `finance.vendor_payment.create` | `{ version }`; only its author, only while waiting |
| `POST /payables/payments/{id}/cancel` | `finance.vendor_payment.pay` | `{ reason, version }`; approved, not yet paid |
| `POST /payables/payments/{id}/paid` | `finance.vendor_payment.pay` | `{ paymentDate, referenceNumber (required unless CASH), version }`. The bank account must still be the ACTIVE one. Posts Dr Vendors payable, Cr the paid-from account; bills become PARTIALLY_PAID or PAID |
| `POST /payables/payments/{id}/reverse` | `finance.vendor_payment.reverse` | `{ reason, version }`; not by the person who marked it paid (403; also a CHECK). Reversing entry; the bills are payable again |
| `GET /payables/claims` | any of `finance.expense.create\|view\|approve\|reimburse` | `?status=&mine=true&q=(number or title)&cursor=&pageSize`. Without view/approve/reimburse only one's own claims |
| `GET /payables/claims/{id}` | same | Others' claims → 404 unless the member may see all |
| `POST /payables/claims` | `finance.expense.create` | `{ title, projectId? (needs project.view there), notes?, lines: [{ expenseDate (not in the future), category, description, amount }] }` (1–50). Opens an approval request; `EXP-00001`. On approval: Dr the category's expense account, Cr Staff reimbursements payable |
| `POST /payables/claims/{id}/withdraw` | `finance.expense.create` | `{ version }`; only the claimant, only while waiting |
| `POST /payables/claims/{id}/reimburse` | `finance.expense.reimburse` | `{ paidFromAccountId, mode, paymentDate, referenceNumber?, version }`; approved claims, never by the claimant (403; also a CHECK). Posts Dr Staff reimbursements payable, Cr the paid-from account |

Bills, payments and claims are decided through `POST /approvals/{id}/decision` (default steps
`finance.bill.approve`, `finance.vendor_payment.approve`, `finance.expense.approve`). Files:
`VENDOR_BILL_COPY` (entity `VENDOR_BILL`, up to 5; view with `finance.bill.view`, add with
`finance.bill.create`) and `EXPENSE_RECEIPT` (entity `EXPENSE_CLAIM`, up to 20; whoever sees the
claim; only the claimant adds or removes, while it waits). `GET /finance/deposit-accounts` is now
also open to `finance.vendor_payment.create|pay` and `finance.expense.reimburse`. Purchase orders
show `billedQuantity` per line and `bills` (only with `finance.bill.view`, else `null`). Wrong state →
422 `INVALID_STATE`; stale `version` → 409. Audit actions:
`vendor_bill.created|posted|rejected|withdrawn|cancelled`,
`vendor_payment.created|approved|rejected|withdrawn|cancelled|paid|reversed`,
`expense_claim.submitted|approved|rejected|withdrawn|reimbursed`.

## 7. Planned resource map

| Area | Endpoints (illustrative) |
| --- | --- |
| Auth (no org header) | `POST /auth/register`, `/auth/login`, `/auth/logout`, `/auth/refresh`, `/auth/password/forgot`, `/auth/password/reset`, `/auth/email/verify`, `/auth/mfa/*`, `GET /auth/csrf` |
| Me (no org header) | `GET/PATCH /me`, `GET /me/organizations`, `GET /me/organizations/{id}/context` (permissions, settings), `GET/DELETE /me/sessions`, `PUT /me/last-organization` |
| Invitations | `GET /invitations/{token}`, `POST /invitations/{token}/accept` |
| Organization | `POST /organizations` (create), `GET/PATCH /organization` (current, from header), `/organization/settings`, `/organization/members`, `/organization/invitations`, `/organization/roles`, `/organization/branches`, `/organization/audit-logs` |
| Permissions | `GET /permissions` (catalogue) |
| Projects | `/projects`, `/projects/{id}/phases`, `/projects/{id}/milestones`, `/projects/{id}/team` |
| Properties | `/buildings`, `/floors`, `/property-types`, `/units` (`?projectId=`), `/units/{id}/pricing`, `/units/{id}/block`, `/parking-spaces` |
| CRM | `/leads`, `/leads/{id}/activities`, `/leads/{id}/follow-ups`, `/site-visits`, `/lead-sources`, `/leads/import`, `/leads/{id}/convert` |
| Customers | `/customers`, `/customers/{id}/kyc`, `/customers/{id}/ledger` |
| Bookings | `/bookings` (POST = hold), `/bookings/{id}/confirm`, `/cancel`, `/transfer`, `/agreement`, `/payment-plans`, `/bookings/{id}/schedule` |
| Finance | `/invoices`, `/invoices/{id}/issue`, `/payments`, `/payments/{id}/allocations`, `/payments/{id}/reverse`, `/receipts`, `/expenses`, `/expense-categories`, `/accounts`, `/journal-entries`, `/fiscal-years`, `/vendor-bills`, `/vendor-payments` |
| Procurement | `/purchase-requests`, `/vendor-quotations`, `/purchase-orders`, `/goods-receipts` |
| Inventory | Built in 7.2 under `/stock` (see above); later: `/material-requests` |
| Construction | `/construction/milestones`, `/construction/activities`, `/work-orders`, `/daily-site-reports`, `/quality-inspections` |
| Vendors | `/vendors`, `/contractors`, `/contractors/{id}/assignments` |
| HR | `/employees`, `/departments`, `/designations`, `/leave-requests`, `/attendance` |
| Legal | `/compliance-items`, `/legal-approvals` |
| Documents | `POST /documents/upload-url`, `POST /documents/{id}/complete`, `GET /documents/{id}/download-url`, `/documents?entityType=&entityId=` |
| Tasks / approvals / notifications | `/tasks`, `/approvals`, `/approvals/{id}/approve`, `/notifications`, `/notifications/read` |
| Dashboard / reports | `GET /dashboard/summary`, `GET /reports/{reportKey}`, `POST /exports` (async), `GET /exports/{id}` |
| Health (public) | `GET /health/live`, `GET /health/ready` |

The brief's `/api/v1/properties` and `/api/v1/inventory` examples map to `/units` (property units)
and `/inventory-items` / `/stock`. This avoids confusing "property inventory" (units for sale)
with "material inventory".
