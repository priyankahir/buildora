# Security Test Plan

Status: **Proposed (Phase 0).** Every test below is automated, unless it is marked *manual*.
They run in CI against real PostgreSQL + Redis (Testcontainers). Fixtures always include
**Org A and Org B**, each with an Owner, an Admin, a Sales Executive, an Accountant, a
Read-Only user, and a user who is a member of **both** orgs with different roles.

Phase where each group becomes mandatory is shown in brackets.

## Tenant isolation — SEC-TEN [Phase 2]
| ID | Test | Expected |
| --- | --- | --- |
| TEN-01 | Org A user lists every tenant resource type | Only Org A rows |
| TEN-02 | Org A user GET/PATCH/DELETE an Org B resource id (every module) | 404, no change |
| TEN-03 | `X-Organization-Id` = org the user is not a member of | 404 + security event |
| TEN-04 | `X-Organization-Id` missing / malformed on tenant route | 400 |
| TEN-05 | Body references an Org B FK (customerId, unitId, vendorId…) | 409/422 (FK violation), nothing created |
| TEN-06 | App role query with no tenant context | 0 rows; INSERT rejected |
| TEN-07 | Tenant context set to random UUID | 0 rows |
| TEN-08 | INSERT with organization_id ≠ context | Rejected by WITH CHECK |
| TEN-09 | Rollback, then reuse the same pooled connection | No residual `app.org_id` |
| TEN-10 | 200 concurrent mixed-org requests over a 5-connection pool | 0 leaked rows (assert every returned row's org) |
| TEN-11 | Job with Org A payload tries Org B entity | Not found; job fails safely |
| TEN-12 | Job with missing/invalid org id | Rejected at enqueue and at process |
| TEN-13 | Redis cache: Org A dashboard after Org B warms cache | Org A values only (key includes org) |
| TEN-14 | Dual-member user switches org | Permissions change to that org's roles; no data from previous org |
| TEN-15 | DB catalogue: every `organization_id` table has RLS enabled+forced+policy | Pass, otherwise CI fails |
| TEN-16 | App DB role is NOSUPERUSER, NOBYPASSRLS, not table owner | Pass |
| TEN-17 | S3 download URL request for Org B document | 404 |
| TEN-18 | Uniqueness per org: Org B can use project code already used by Org A | Allowed (no cross-tenant enumeration) |

## Authentication & sessions — SEC-AUTH / SEC-SES [Phase 4]
| ID | Test | Expected |
| --- | --- | --- |
| AUTH-01 | Password stored as Argon2id | Hash prefix `$argon2id$`; never plain text in DB/logs |
| AUTH-02 | Login unknown email vs wrong password | Identical response body/status; timing within tolerance |
| AUTH-03 | 11 failed logins on one account | Locked; security event |
| AUTH-04 | IP rate limit on login | 429 after threshold |
| AUTH-05 | Unverified email creates organization | 403 `EMAIL_NOT_VERIFIED` |
| AUTH-06 | Reset token reused / expired | 400; sessions revoked after successful reset |
| SES-01 | Expired access token | 401; refresh succeeds with valid refresh token |
| SES-02 | Refresh token rotation | New token issued; old marked used |
| SES-03 | **Reuse old refresh token** | 401; entire family + session revoked; event logged |
| SES-04 | Logout | Refresh revoked; access token rejected (denylist) within seconds |
| SES-05 | Revoke other sessions | Other devices get 401 |
| SES-06 | Cookie flags | HttpOnly, Secure, SameSite=Lax, `__Host-` prefix, correct Path |
| SES-07 | Tampered JWT (alg none, wrong signature, changed sub) | 401 |
| SES-08 | No token in any JSON response body or localStorage (Playwright check) | Pass |

## Access control — SEC-AC / SEC-PE / SEC-IDOR [Phase 5]

Phase 5 status: AC-01, AC-02, PE-01…PE-04 and IDOR-01 (roles) **pass**. AC-03…AC-05 need projects,
leads and state machines (Phase 6+). Also passing: AUD (audit written in the same transaction,
append-only even for the owner role, isolated per organization), MFA (enrolment, replay, recovery
codes, 5-attempt challenge, lockout counting, disable needs password + code), XSS-02 (nonce CSP).

| ID | Test | Expected |
| --- | --- | --- |
| AC-01 | Generated matrix test: every route × every default role | Allowed/denied exactly as `ROLE_PERMISSION_MATRIX.md` (matrix is data-driven from code) |
| AC-02 | Route without permission declaration | Startup check fails |
| AC-03 | Project-scoped Sales Exec accesses another project's units/bookings | 404 / 403 |
| AC-04 | `crm.lead.view_own` user requests others' leads | Excluded from list; 404 by id |
| AC-05 | Action not allowed in state (cancel EXPIRED booking, edit POSTED journal) | 422 `INVALID_STATE` |
| PE-01 | Admin assigns Owner role | 403 |
| PE-02 | Member edits own roles | 403 |
| PE-03 | Grant permission the granter lacks | 403 |
| PE-04 | Remove last Owner | 409 |
| PE-05 | Mass assignment: body includes `organizationId`, `status`, `version`, `createdBy` | Ignored |
| IDOR-01 | Sequential/guessed UUIDs across modules | 404 |

## Injection, XSS, CSRF — [Phase 1 baseline, extended per module]
| ID | Test | Expected |
| --- | --- | --- |
| INJ-01 | SQL meta-characters in search/sort/filter params | Validation 422 or treated as literal |
| INJ-02 | Lint: no `$queryRawUnsafe`/`$executeRawUnsafe` | Pass |
| XSS-01 | Stored payloads in names/notes rendered in tables, drawers, PDFs, exports (CSV formula injection `=cmd`) | Escaped; CSV cells prefixed |
| XSS-02 | CSP header present with nonce; no inline script without nonce | Pass |
| CSRF-01 | Unsafe request without CSRF header | 403 |
| CSRF-02 | Cross-origin `Origin` header | 403 |

## Files — SEC-FILE [Phase 8 docs, baseline Phase 6]
| ID | Test | Expected |
| --- | --- | --- |
| FILE-01 | Disallowed extension/MIME | 422 at upload-url |
| FILE-02 | Oversized upload against presigned POST | S3 rejects |
| FILE-03 | `.exe` renamed `.pdf` (signature mismatch) | Marked REJECTED, not downloadable |
| FILE-04 | EICAR test file | INFECTED, deleted, event |
| FILE-05 | Download before scan complete | 409 `FILE_NOT_READY` |
| FILE-06 | Presigned URL after expiry | 403 from S3 |
| FILE-07 | Bucket public access check (*manual + AWS Config rule*) | Blocked |

## Financial — SEC-FIN [Phase 6–7]
| ID | Test | Expected |
| --- | --- | --- |
| FIN-01 | Same Idempotency-Key twice (sequential and concurrent) | One payment; identical responses |
| FIN-02 | Negative/zero/over-precision amount | 422 |
| FIN-03 | Allocation exceeding payment or invoice outstanding (concurrent too) | 409; no partial rows |
| FIN-04 | UPDATE/DELETE on POSTED journal line via app role | DB error |
| FIN-05 | Unbalanced journal posting | Rejected |
| FIN-06 | Posting into CLOSED fiscal year | 422 |
| FIN-07 | Client-sent total differs from server-computed | Server value used / 422 |
| FIN-08 | Approver = creator when org requires separation | 403 |

## Abuse & export — SEC-ABUSE / SEC-EXP
| ID | Test | Expected |
| --- | --- | --- |
| ABUSE-01 | `pageSize=100000` | Capped / 422 |
| EXP-01 | Export without `*.export` permission | 403 |
| EXP-02 | Export download link used by another user | 404 |
| EXP-03 | Export creates audit + security event | Pass |

## Manual / periodic [Phase 10]
- External penetration test before first paying customer.
- OWASP ZAP baseline scan in CI against staging.
- Dependency and container image scanning (Trivy).
- Review of IAM policies (least privilege), S3 bucket policies, security groups.
- Restore-from-backup drill.
