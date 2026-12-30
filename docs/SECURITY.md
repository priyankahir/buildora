# Security Architecture

Status: **Proposed (Phase 0).** Based on OWASP ASVS 4/5 (Level 2 target) and the OWASP API
Security Top 10. Tenant isolation is covered in depth in `TENANT_ISOLATION.md`.

---

## 1. Assets and trust boundaries

| Asset | Why it matters |
| --- | --- |
| Tenant business data (customers, KYC, bookings, prices) | Commercially sensitive; personal data under India's DPDP Act 2023 |
| Financial records | Integrity and legal retention |
| Credentials, sessions, refresh tokens | Account takeover |
| Documents in S3 | Agreements, ID proofs |
| Platform admin access | Highest privilege |

Trust boundaries: browser ↔ proxy (untrusted input) · Next.js server ↔ API (internal, still
authenticated with the user's cookies) · API ↔ Postgres/Redis/S3 (private network, least-privilege
credentials) · workers ↔ queue (payloads re-validated).

## 2. Authentication

**Implemented in Phase 4 (2026-12-25)**: `backend/src/modules/auth/*`, `middlewares/csrf.ts`,
`middlewares/rate-limit.ts`; tests in `modules/auth/__tests__` and `modules/invitations/__tests__`.

Deliberate differences from the original design below:
- **Session revocation:** the session row is checked in the database on every request (one
  primary-key lookup) instead of a Redis denylist. Revocation (logout, sign out other devices,
  password reset, token reuse) is immediate and there is no cache to keep in sync.
- **Refresh rotation grace:** a refresh token re-presented within 15 seconds of its first use (two
  tabs refreshing at the same moment) is rotated again instead of being treated as theft. After
  15 seconds, a replay revokes the whole session. The web client also serialises refreshes per tab.
- **Deferred:** MFA (TOTP) moves to Phase 5. The breached-password (HIBP) check is deferred; a small
  common-password list is enforced now. (MFA and the nonce-based CSP were delivered in Phase 5.)
- **Email delivery:** development writes `.eml` files to `backend/tmp/mail` (emails contain sign-in
  links, so they are never logged). Real delivery (SES/SMTP) arrives with deployment (Phase 10).
- **Registration answers identically** for new and existing emails. Existing accounts receive a
  "you already have an account" email; registering from an invitation link marks the email verified.

| Control | Design |
| --- | --- |
| Password hashing | Argon2id (memory 19 MiB, t=2, p=1 minimum, per OWASP), tuned to ~100–250 ms on prod hardware; params stored in the hash string so they can be upgraded on login |
| Password policy | Minimum 10 characters, max 128; check against a breached-password list (k-anonymity HIBP range API or a local top-100k list) [decision in Phase 4]; no composition rules |
| Email verification | Required before creating an organization or accepting sensitive roles |
| Login throttling | Per account: progressive delay, lock 15 min after 10 failures. Per IP: 20 attempts / 15 min (Redis). Uniform error "Invalid email or password" |
| Account enumeration | Same response and similar timing for registration, login and password-reset flows whether or not the email exists |
| Access token | JWT (HS256 with 256-bit secret from Secrets Manager, or EdDSA), 10-minute lifetime; claims `sub, sid, iat, exp, jti`; cookie `__Host-bld_at; HttpOnly; Secure; SameSite=Lax; Path=/` |
| Refresh token | 256-bit random opaque value; stored as SHA-256 hash; cookie `__Host-bld_rt` (a `__Host-` cookie must use `Path=/`, so the server accepts it only on `/api/v1/auth/refresh`); 14-day sliding, 30-day absolute session cap |
| Rotation & reuse detection | Each refresh issues a new token and marks the old one `used_at`. Re-presenting a used token → revoke the **entire family and session**, log `REFRESH_TOKEN_REUSE` security event, notify the user by email |
| Session revocation | Logout, "log out other devices", admin revoke, password change (revokes all other sessions). Revoked `sid` cached in Redis until max access-token expiry, so revocation takes effect within seconds |
| Password reset | Single-use hashed token, 30 min expiry, invalidates all sessions on success |
| MFA | TOTP (RFC 6238) optional per user; org setting to **require** MFA for roles with sensitive permissions (finance post, member manage) |
| Storage | No tokens in localStorage/sessionStorage. Frontend never reads auth tokens |

### Phase 5 additions (2026-12-25)

- **Two-factor authentication (TOTP, RFC 6238)**, optional per user: `modules/mfa/*`. The
  secret is encrypted at rest (AES-256-GCM, `MFA_ENCRYPTION_KEY`, `shared/secret-box.ts`). Codes
  are single-use (the last accepted time step is stored), with ±30 s clock drift. 10 single-use
  recovery codes, stored as SHA-256 hashes. Sign-in: correct password → `{ mfaRequired: true }`
  plus an HttpOnly, SameSite=Strict `bld_mfa` cookie (5 minutes, 5 attempts) →
  `POST /auth/mfa/verify`. Wrong codes count towards the same account lockout as wrong passwords.
  Turning MFA off or regenerating codes needs the password **and** a current code; both send an email.
- **Organization setting "require two-factor"** (`organization_settings.require_mfa`): members
  without MFA get `403 MFA_REQUIRED` on every tenant request and are shown the setup screen.
  Only someone who uses MFA can turn it on (no self lock-out). Deviation from the table in §2: it
  applies to **all** members, not only roles with sensitive permissions (simpler and stricter).
- **Strict Content-Security-Policy** on every page with a per-request nonce
  (`frontend/src/proxy.ts`, `lib/csp.ts`): scripts only with the nonce + `strict-dynamic`;
  `frame-ancestors 'none'`, `object-src 'none'`. Styles allow `'unsafe-inline'` because UI
  components use inline style attributes (inline CSS cannot run code). All pages render per request.
- **Rate limits**: `/me/password` and `/me/mfa/*` now use the strict auth limiter (20 / 15 min / IP).
- **Permission denials** on tenant routes are written to `security_events` (`PERMISSION_DENIED`).
- **Review hardening (Phase 6.1 review):** each MFA sign-in attempt is reserved atomically before
  the code is checked, so parallel guesses cannot exceed 5 per challenge; the access log masks the
  invitation token in `/invitations/{token}` URLs and `token=` query values (since the Phase 6.2
  review also `phone=`, `email=` and `q=` values: personal data typed into searches); unit changes take a
  row lock before their state checks; a price editor without `property.pricing.view` keeps the
  existing internal floor price; access to an archived project can be removed (not granted).

## 3. Authorization

**Implemented in Phase 5:** role editor with escalation guards (`modules/roles`), route registry
audit (`middlewares/route-registry.ts`: the API refuses to start if a tenant route lacks
`requirePermission()` or `allowAnyMember()`), generated route × role test
(`modules/authz/__tests__/route-matrix.integration.test.ts`). Role-editing rules: you can only
add or remove permissions you hold; the Owner role cannot be edited; built-in roles keep their
name and cannot be deleted; custom roles can be deleted only when nobody holds them; a non-Owner
cannot edit a role they hold. **Project-scoped grants (check #4) move to Phase 6**, where the
projects table is created.

Six checks per sensitive request (brief §6.2), each in a defined place:

| # | Check | Where |
| --- | --- | --- |
| 1 | Authenticated | `authenticate` middleware |
| 2 | Active member of the org | `resolveOrganization` middleware |
| 3 | Has permission | `requirePermission(key)` on the route |
| 4 | Has access to this project | `requireProjectAccess` / service checks `ctx.projectScopes` |
| 5 | Resource belongs to the org | Scoped repository query + RLS + composite FKs → 404 |
| 6 | Action allowed in current state | Service state machine (e.g. cannot cancel a REGISTERED booking without the `booking.cancel_registered` permission and approval) |

Other rules:
- Deny by default: a route without a declared permission fails a startup check (route
  registry audit), unless explicitly marked `public` or `authenticatedOnly`.
- **Privilege escalation guards**: a member cannot grant a permission they do not hold; cannot
  edit their own roles; only Organization Owners can grant Owner; the last Owner cannot be removed.
- **Mass assignment**: Yup schemas define allowed fields; `stripUnknown`; server-owned
  fields (`organizationId`, `status`, `createdBy`, `version`, amounts derived from pricing) are
  never taken from the body.
- Field-level sensitivity: customer KYC numbers are returned masked unless the user holds
  `customer.kyc.view`; viewing unmasked data creates an audit record.
  **As built (Phase 6.2):** the full PAN is stored only encrypted (AES-256-GCM, `KYC_ENCRYPTION_KEY`,
  which must differ from `MFA_ENCRYPTION_KEY`) plus a masked copy; only the last 4 Aadhaar digits are
  ever stored (the full number is discarded on receipt). Everyone with `customer.view` sees masked
  values; `POST /customers/{id}/kyc/reveal` (`customer.view` + `customer.kyc.view`, response `Cache-Control: no-store`)
  returns the full PAN and writes a `customer.kyc_revealed` audit record. Audit records of KYC changes
  carry only "changed: yes/no" flags and the status, never the numbers. Verifying or rejecting KYC needs
  `customer.edit` + `customer.kyc.view`.
  **Purchasing (Phase 7.4):** purchase requests and orders go through the approvals engine, so
  nobody approves their own request or order (service check and database trigger); the order's
  value for the rules is its total with GST. An order can only buy what an approved request asked
  for (quantity ≤ still to order, checked under a row lock on the request, so two orders cannot take
  the same quantity), only from an active *supplier*, and from a quotation only that supplier's
  quoted items. What an order or request is about (supplier, store, project, amounts, number) is
  frozen by triggers; statuses move only along allowed paths; lines are append-only (no UPDATE or
  DELETE for the app role). Goods receipts post stock at the order rate in the same transaction
  (the stock rules below apply) and are posted documents, so they never change; the receipt's
  order and delivery note are frozen too.
  **Payables & expenses (Phase 7.5):** a bill can only charge for goods actually received and not
  billed yet (checked under a lock on the purchase order row, so two bills cannot bill the same
  receipt), at the order's rate and GST; anything else, and every bill without an order, waits for
  approval by someone else. A supplier invoice number is accepted once per vendor (service check and
  a partial unique index). Vendor payments are approved before money moves, are prepared once per
  `Idempotency-Key`, can only take what is left to pay on each bill (bills locked in id order;
  amounts in unpaid payments are held), and go by bank transfer only to the vendor's ACTIVE,
  four-eyes-approved bank account (re-checked when marked paid; responses show only the bank, IFSC
  and last 4 digits). Reversal of a paid payment needs a second person (service check and CHECK);
  nobody reimburses their own expense claim (same). Every posting goes through the ledger in the
  same transaction; corrections are reversing entries. Triggers allow only the status paths, freeze
  amounts, parties and ledger links, and lines and allocations are append-only. Claims are visible
  only to the claimant and to finance (`finance.expense.view|approve|reimburse`); others get 404,
  and receipts follow the claim (only the claimant adds them, while it waits).
  **Approvals engine (Phase 7.3):** who approves what is data (rules), so its records are
  guarded like money. The requester never decides their own request and one person decides at most
  one step (service check and database trigger); a decided request or step can never change, and
  what a request is about (document, amount, project, rule, requester) is frozen while it waits
  (triggers). Steps are copied into the request when it opens, so changing a rule cannot alter a
  request already waiting. Deciding needs `approval.act` plus the step's role (or, on a default
  step, the approve permission) for the document's project; a request is visible only to the
  requester, people who acted, possible approvers and settings managers. Rules are kept by
  `org.settings.manage` and every change is audited.
  **Stock (Phase 7.2):** stock is money on a shelf, so its records are tamper-evident. Ledger rows
  (`stock_transactions`) and document lines can never be changed or deleted (trigger, and the app
  role has no UPDATE/DELETE on them); a posted, rejected or withdrawn document cannot change
  (trigger). Adjustments, the usual route for hiding theft or loss, change stock only after someone
  **other than the requester** approves them (`inventory.adjust.approve`, sensitive; service check
  and database CHECK; since 7.3 through the approvals engine, whose rules can require more steps). Balances are CHECKed never to go negative.
  **Vendor bank accounts (Phase 7.1):** where supplier payments will go, so a changed account is a
  classic fraud route. A new or changed account is stored as a `PENDING` row and becomes the
  account payments use only when someone **other than the person who entered it** approves it
  (`vendor.bank.approve`, given to Finance Manager and Admin, deliberately not to Procurement
  Manager who manages vendors). The four-eyes rule is enforced in the service and by a database
  CHECK. The full number is stored only encrypted (AES-256-GCM, the same `KYC_ENCRYPTION_KEY`) next
  to its last 4 digits, shown masked everywhere, and returned only by the audited
  `POST /vendors/{id}/bank-accounts/{bankId}/reveal` (`vendor.bank.approve`, `no-store`; on screen
  for 30 seconds, never cached). Account rows are history: a trigger refuses edits of the account
  itself and backwards status changes, and the app role has no DELETE. Audit records name the bank,
  IFSC and holder, never the number. Validation errors never repeat a submitted number
  (`validateSensitive`, shared with KYC).
  **Personal data in the audit log (Phase 6.2 review):** for leads, customers and site-visit
  feedback the audit log records only THAT contact details (phone, email, date of birth, address,
  pincode, notes) changed — `"(previous value)"` / `"(new value)"` — never the values, so holders of
  `org.audit.view` alone cannot read them. The lead duplicate check only counts leads the caller may
  not open (`hiddenLeadCount`), so it cannot be used to look up other salespeople's leads. Emails are
  limited to everyday characters (no `?`, `&`, `=`, `#`) and `mailto:` links are escaped.
  **Booking controls (Phase 6.3):** double selling is prevented twice — every booking action takes
  the unit's row lock first, and the partial unique index `bookings_one_live_per_unit` rejects a second
  live booking whatever the code does. Bookings needing approval follow **four-eyes** (the requester
  cannot approve), and approving a discount or below-minimum price needs `booking.discount.approve`.
  The unit's internal minimum price is never revealed in approval reasons or booking responses; to
  members without `property.pricing.view` the quote's reasons look the same above and below it, so
  trying discounts cannot reveal it (second review). A customer row is locked `FOR SHARE` while it
  is booked, so archiving cannot race a hold. A booking names its lead only to members who may
  open that lead. Price
  and schedule are frozen copies; booking history rows, price lines, cancellations and transfers are
  insert-only for the app role. Holds expired by the system are audited with actor **System**, never
  as the member whose request noticed them.
  **Finance controls (Phase 6.4):** posted journal entries are immutable at
  database level (triggers reject any change except POSTED → REVERSED, and any line change outside
  DRAFT), a deferred constraint trigger re-checks that every posted entry balances at COMMIT, and the
  app role cannot DELETE or TRUNCATE finance tables (receipts are insert-only). Corrections are
  reversing entries. **Four-eyes:** a manual journal is posted by someone other than its author, and a
  payment is reversed by someone other than its recorder. `POST /finance/payments` requires an
  `Idempotency-Key`, so retries never record money twice (a reused key with a different request →
  409). Nothing is posted into a closed fiscal year. Every demand, payment and posting is audited in
  the same transaction.

**View as another member (impersonation).** An Owner can see Buildora exactly as one member of
their own organization sees it, to check what that member can access. The safeguards:
- Only `org.member.impersonate` holders (the Owner role; the Admin template excludes it), only
  with MFA turned on, never for themselves, another Owner, an inactive member or another org.
- **Read-only:** `resolveOrganization` refuses every unsafe request with
  `IMPERSONATION_READ_ONLY`, except the one that stops viewing. The owner's identity (`userId`)
  never changes, so sign-in, account and MFA routes still act on the owner.
- At most 30 minutes (DB CHECK); bound to the sign-in session that started it, so other devices
  and a new sign-in are unaffected; ends itself when it expires or the member is suspended or
  promoted to Owner.
- The member is emailed when it starts; start and stop are audited (rows that cannot be edited
  or deleted), and a red banner with "Stop viewing" stays on every page.
- Permissions are re-resolved for the member on every request, as for any member, so the view
  never shows more than the member could see.

## 4. API security

| Control | Design |
| --- | --- |
| Validation | Yup on params, query and body; strict types; max lengths on all strings; enums whitelisted |
| SQL injection | Prisma parameterised queries; `$queryRaw` only with tagged templates; `$queryRawUnsafe` banned by lint rule |
| Headers | helmet: HSTS (preload after go-live), `X-Content-Type-Options`, `Referrer-Policy`, frame-ancestors none; strict CSP on the Next.js app (nonces) |
| CORS | Production: none needed (same origin). Dev: explicit allow-list, credentials true |
| CSRF | SameSite=Lax cookies **plus** double-submit token (`bld_csrf` cookie ↔ `X-CSRF-Token` header) **plus** Origin check on POST/PUT/PATCH/DELETE |
| Rate limits | Global per IP; per-user per-route-group; stricter on auth, invitation, export and file-upload routes; Redis-backed |
| Body limits | JSON 1 MB; file uploads never go through the API (direct to S3) |
| Errors | Central handler; production responses carry `code`, `message`, `requestId`, never stack traces or SQL |
| Logging | pino with redaction paths (`password`, `token`, `authorization`, `cookie`, `*.pan`, `*.aadhaar`, `secret*`) |
| Idempotency | `Idempotency-Key` header required on payment creation and recommended on other financial POSTs |
| Pagination caps | `pageSize ≤ 100` everywhere; exports run as background jobs with row caps |
| Dependency security | `yarn npm audit` in CI, Dependabot/Renovate, lockfile committed. Known open advisories (2026-12-30 audit), all in development tooling and not in the running app: `mysql2` and `effect` (via the Prisma 7.10.1 CLI and `@prisma/config`; 7.10.1 is the latest 7.x and Prisma 8 needs Node ≥ 24.11), `minimatch`, `tar`, and the ESLint 9 end-of-life notice (pinned until eslint-config-next supports 10). Re-check when Node or Prisma is upgraded. Runtime packages added after Phase 6.6: `axios` 1.23.0 (pinned exactly, published with provenance; the single HTTP client in `frontend/src/lib/api-client.ts`, same-origin cookies only, no automatic XSRF cookie handling) and `react-multiselect-ui` 2.1.0 (one maintainer, bundles its own Radix Popover, cmdk and tailwind-merge; kept behind `components/shared/multi-select.tsx` and patched via `.yarn/patches/` so its popover works inside dialogs and has no nested buttons — review the patch on every upgrade). Development only: `@playwright/test` 1.66.1 (pinned; end-to-end tests, uses the installed Chrome locally). Known upstream issue: Prisma 7.10's query engine sometimes sends two queries at once on a transaction's connection, which `pg` reports as a deprecation warning (harmless now, an error in `pg` 9); re-check when upgrading Prisma or `pg`. |
| Secrets | `.env` only locally (gitignored); AWS Secrets Manager in prod; env validated at boot |

## 5. Data protection

- TLS everywhere (ALB → targets over TLS inside the VPC where practical).
- RDS encryption at rest (KMS); S3 SSE-KMS; Redis in-transit encryption + AUTH.
- Application-level encryption (AES-256-GCM, KMS-managed key) for MFA secrets and full KYC numbers;
  masked copies (`XXXX-XXXX-1234`) stored for display.
- DPDP Act considerations: purpose limitation, consent record for customer data capture, data
  principal requests (access/correction/erasure), breach notification procedure.
  **Requires legal review before launch; Buildora makes no compliance claim until then.**

## 6. File security

| Step | Control |
| --- | --- |
| Request upload | `POST /documents/upload-url` with name, size, declared type, target entity. Server checks permission + entity ownership; extension and MIME are on the allow-list (pdf, jpg, png, webp, docx, xlsx, dwg [decide]); max size per type (e.g. 25 MB) |
| Upload | Presigned **POST** with `content-length-range`, fixed `Content-Type`, key `org/{orgId}/…/{uuid}` (no user-supplied path); 5-min expiry |
| Quarantine | `documents.scan_status = PENDING`; object tagged `scan=pending`; bucket policy denies GET on non-clean tags |
| Verify | Worker reads magic bytes (signature must match the declared type), malware scan (GuardDuty Malware Protection / ClamAV), image re-encode for thumbnails |
| Release | `CLEAN` → downloadable; `INFECTED` → object deleted, security event, uploader notified |
| Download | `GET /documents/:id/download-url` → permission + RLS lookup → 5-min presigned GET with `Content-Disposition: attachment` |
| Bucket | Block Public Access on, no public ACLs, TLS-only bucket policy, versioning on, lifecycle rules |
| Delete | Soft delete in DB; S3 object deleted by retention job; financial/legal documents follow retention rules |

**As built in Phase 6.5.** Allow-list decided: PDF, JPEG, PNG, WebP for payment proofs (10 MB,
10 per payment); JPEG and PNG for the organization logo (2 MB). The declared type must match the
file name's extension at request time and the file signature (magic bytes) at completion. Checks run
synchronously in `POST /documents/{id}/complete` (size, signature, scanner); there is no background
quarantine yet. The scanner is a seam (`FileScanner`): development and tests use "none" (logged
once; signature checks still run) — **a real scanner (GuardDuty Malware Protection or ClamAV) must
be plugged in before production uploads are enabled (Phase 10).** Rejected files keep their row
(`REJECTED` + reason) and their bytes are removed.

Two storage drivers: `s3` (production; presigned POST limited to the exact size and type,
5-minute presigned GET with forced `Content-Disposition`) and `local` (development only — config
validation refuses it in production; bytes go through `PUT /documents/{id}/content` with an
exact-size limit, downloads use 5-minute HMAC-signed `/api/v1/files/{token}` links whose key is
derived from `JWT_ACCESS_SECRET` with HKDF). Every download link is issued only after the
permission check of the record the file belongs to, and the file route re-reads the row inside the
token's organization, so deleted or replaced files are never served. Files are answered with
`nosniff`, `CSP: sandbox` and `no-store`; only images may be shown inline.

**Generated PDFs** (receipts, demand letters, allotment letters, booking forms) are rendered by
pdfmake with fonts loaded into memory and both its URL and file-system access policies set to deny
everything, so text in a record can never make the engine fetch a remote resource or read a local
file. The logo is embedded from private storage as a data URL; a logo that cannot be decoded is
dropped rather than failing the document.

## 7. Financial security

- Separate permissions for record vs approve vs post vs reverse (segregation of duties). The
  org can require that the approver ≠ the creator.
- All money movements are transactional, idempotent, audited and never deleted.
- Amounts derived server-side (price components, tax) — the client never sends a total that is trusted.
- Payment gateway callbacks (Phase 9): HMAC signature verification, idempotent processing by
  gateway event id, amount and order re-verification against the DB, replay window check.
- Approval thresholds configurable (e.g. discounts > 2% or refunds need Finance Manager approval).

## 8. Audit and security events

**Implemented in Phase 5:** `audit_logs` (actor stored as a snapshot: member id + name, no foreign
key), written by `modules/audit/audit.writer.ts` inside the same transaction as the change, for
organization, member, invitation, role and security-setting changes. Append-only is enforced by a
trigger for every role, including the table owner. Read via `GET /organization/audit-logs`
(`org.audit.view`) and the Settings → Audit log screen.


- `audit_logs`: `organization_id, actor_member_id, actor_type (MEMBER, SYSTEM, PLATFORM_SUPPORT),
  action, entity_type, entity_id, before JSONB, after JSONB (sensitive fields redacted), ip,
  user_agent, request_id, created_at`. Written in the **same transaction** as the change.
  Append-only: app role has INSERT/SELECT only; an UPDATE/DELETE trigger raises an error.
- `security_events`: logins, failures, lockouts, token reuse, cross-tenant attempts, permission
  denials on sensitive routes, MFA changes, exports. Feeds alerting in Phase 10.

## 9. WebSockets (if added later)

Authenticate on handshake using the same session cookie; verify membership before joining
`org:{orgId}:*` rooms; authorize each subscription; never broadcast across orgs; revalidate on
`authz_version` change.

## 10. Threat model (STRIDE summary)

| Threat | Example attack | Controls | Test IDs |
| --- | --- | --- | --- |
| SQL injection | `?sort=name;DROP…` | Prisma params; sort/filter fields whitelisted in Yup | SEC-INJ-* |
| XSS | Lead name `<script>` rendered in table | React escaping; no `dangerouslySetInnerHTML` without sanitiser; strict CSP; HttpOnly cookies limit token theft | SEC-XSS-* |
| CSRF | Malicious site posts to `/payments` | SameSite=Lax + CSRF token + Origin check | SEC-CSRF-* |
| IDOR | `GET /bookings/{otherOrgId}` | Scoped query + RLS → 404 | SEC-IDOR-* |
| Cross-tenant leakage | Forged `X-Organization-Id`, FK injection, cache key collision, job mix-up | Membership check, composite FKs, org-keyed cache, per-org jobs | SEC-TEN-* |
| Broken access control | Sales exec calls `/journal-entries/post` | `requirePermission`, route registry audit | SEC-AC-* |
| Privilege escalation | Admin grants self Owner; editing own roles | Escalation guards | SEC-PE-* |
| Brute force / credential stuffing | 10k logins per minute | Throttling, lockout, breached-password check, MFA | SEC-AUTH-* |
| Session theft | Stolen cookie reused | Short access TTL, HttpOnly/Secure, session revocation, new-device email | SEC-SES-* |
| Refresh replay | Old refresh token reused | Rotation + family revocation | SEC-SES-* |
| File upload attack | Polyglot PDF, EXE renamed `.jpg`, oversized file | Allow-list, signature check, scan, quarantine, presigned size limits | SEC-FILE-* |
| Payment manipulation | Negative amount, over-allocation, replayed request, client-sent total | Yup `> 0`, locked allocation checks, idempotency key, server-side pricing | SEC-FIN-* |
| API abuse / scraping | Enumerate customers via pagination | Rate limits, page caps, export permission + audit | SEC-ABUSE-* |
| Unauthorized export | Sales exec exports all leads | `*.export` permissions, async export audited, links bound to user | SEC-EXP-* |
| Repudiation | "I never cancelled that booking" | Audit log in same transaction, immutable | SEC-AUD-* |
| Information disclosure | Stack trace in 500 response | Production error handler | SEC-ERR-* |
