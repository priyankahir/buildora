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
| Inventory | `/warehouses`, `/inventory-items`, `/stock` (balances), `/stock-transactions`, `/material-requests`, `/stock-transfers`, `/stock-adjustments` |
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
