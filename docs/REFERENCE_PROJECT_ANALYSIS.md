# Reference Project Analysis

**Status: no React + Laravel reference project was available. Buildora's architecture is
designed independently from established multi-tenant SaaS practice.**

Date: 2026-12-25 · Method: read-only inspection, no files modified, no commands run inside
any inspected project, no secrets recorded.

---

## 1. Existing project overview

The brief describes a React + Laravel multi-tenant application with organizations, roles,
permissions and custom domains, expected near `../existing-reference/`.

### What was searched

| Location | Method | Result |
| --- | --- | --- |
| `D:\VS PROGRAM\` (all 25 sibling folders) | Recursive search for `artisan`, `composer.json`, `*tenant*`, `*organization*` (excluding `node_modules`, `vendor`, `.git`) | No Laravel project, no tenant code |
| `D:\` (entire drive) and `C:\Users\Admin\` | Recursive search for Laravel's `artisan` file | None found |
| `D:\VS PROGRAM\workspace-backend` | Read `package.json`, listed `src/` | Express 5 + Mongoose + JWT login starter (12 files). Single `User` model, no organizations, tenancy or roles |
| `D:\capability_2\capability_2` (path supplied by product owner) | Read README, `package.json`, config, full `src/` tree, keyword search | **Personal portfolio website** (Next.js 16, static content). No backend beyond a contact-form route, no database, no auth, no organizations, no tenancy, no custom domains |

### Verdict

| Item | Status |
| --- | --- |
| React frontend of a multi-tenant app | **Not found** |
| Laravel backend | **Not found** |
| Database / migrations | **Not found** |
| Tenant identification, membership, RBAC, custom domains | **Not found — cannot be verified** |

Per the brief ("do not claim that something exists without finding evidence in the code"),
**sections 2–12 below contain no findings**. Nothing in this document should be read as a
description of the missing reference project.

## 2–12. Frontend, backend, database, organization/user relationships, tenant identification, data isolation, authentication, RBAC, API tenant context, relationships, security

**Unverifiable — source not available.** If the reference project is located later, this
document will be rewritten with file-level evidence, and any architectural differences will be
reviewed against `ARCHITECTURE.md`.

## 13. Good patterns (background material only, not a reference implementation)

The portfolio at `D:\capability_2\capability_2` contains a blog article,
"Multi-Tenant Role-Based Access in a MERN SaaS" (`src/data/posts.ts`, around line 501),
plus a real-time chat article (around line 354). They are **prose and short snippets about a
MongoDB system**, not runnable code. The ideas they describe are standard and already
appear in Buildora's design:

- A tenant id on every tenant-owned record, required and immutable, as the leading column of
  compound indexes. → Buildora: `organization_id` + composite indexes (`DATABASE_INDEXING_STRATEGY.md`).
- Tokens carry identity, not authority; permissions are resolved on the server from roles.
  → Buildora: permissions resolved per request from membership (`ROLE_PERMISSION_MATRIX.md`).
- Isolation must be a property of the system, not each developer remembering a filter.
  → Buildora goes further with Postgres RLS as a second, database-enforced layer (`TENANT_ISOLATION.md`).
- WebSocket connections must authenticate and scope events by tenant the same way HTTP does.
  → Buildora `SECURITY.md` §WebSockets.

## 14. Weaknesses and risks (generic risks of the approach described above)

- An application-level filter alone (e.g. a Mongoose plugin) is bypassed by any raw query,
  aggregation or new code path that forgets it. Buildora adds RLS and composite foreign keys.
- "Seed one tenant, tests pass" hides leaks. Buildora's test fixtures always create **at least two
  organizations** (`TESTING_STRATEGY.md`).

## 15. Concepts useful for Buildora

See §13. Plus the brief's own requirements: flexible many-to-many user ↔ organization
membership, verified organization switching, and backend-only authorization.

## 16. Concepts that must not be copied

- **Custom-domain functionality** — excluded from Buildora by decision (registration, DNS
  verification, SSL, domain mapping, domain middleware, domain tables). Tenant context comes
  only from the authenticated user's verified membership.
- MongoDB / document-model patterns — Buildora is relational (PostgreSQL) with database-level
  constraints.

## 17. Final recommendations

1. Proceed with Buildora's independent architecture (`ARCHITECTURE.md`, `TENANT_ISOLATION.md`).
2. If the real React + Laravel project turns up, analyse it read-only and compare. Treat it as
   a source of lessons, not a design to copy.
3. Never weaken Buildora's isolation design to match a reference implementation.
