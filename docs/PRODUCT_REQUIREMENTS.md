# Product Requirements

Status: **Proposed (Phase 0).**

## 1. Product

**Buildora**: "One Platform. Every Project. Complete Control." A multi-tenant Real Estate ERP
SaaS where each builder organization runs its whole business (projects, inventory, sales,
money, materials, sites, people, documents) in an isolated workspace.

## 2. Customers and users

| Segment | Profile | Implication |
| --- | --- | --- |
| Small builders | 1–3 projects, 5–20 staff, often Excel + Tally today | Fast onboarding, sensible defaults, Tally export |
| Mid-size developers | 5–20 projects, multiple sites and branches | Project-scoped access, approvals, reports |
| Large groups | Dozens of projects, hundreds of users | Performance, audit, SoD, potential dedicated DB later |

Primary personas: Owner/Director, Sales Manager, Sales Executive, Accountant/Finance Manager,
Project/Construction Manager, Site Engineer, Procurement/Store Manager, HR, Read-only
stakeholder (investor/partner).

Market assumption (decision D-5): **India-first** (INR, lakh/crore number formatting, GST
fields, RERA registration data, April–March fiscal year), with currency, time zone and fiscal
year configurable per organization.

## 3. Scope

### In scope (product, phased)
Dashboard · organization & members · RBAC · projects · property hierarchy & pricing · CRM/leads
· customers & KYC · bookings & payment plans · finance (receivables, payables, expenses, GL
foundation, receipts) · construction · inventory · procurement · vendors & contractors · HR basics
· legal & compliance tracking · documents · notifications & tasks · approvals · reports ·
customer portal (Phase 8) · subscription billing (Phases 4/9).

### Explicitly out of scope (initial release)
- **Custom domains** (registration, DNS verification, SSL, domain mapping, per-tenant domains).
- AI features (architecture keeps the door open; Phase 9+).
- Statutory GST return filing, e-invoicing/IRN, TDS return filing (export data only; pending CA review).
- Payroll processing (HR stores salary structure references only, if at all).
- Native mobile apps (responsive web first).
- Per-tenant dedicated databases (designed for, not built).

## 4. Non-functional requirements

| Area | Target |
| --- | --- |
| Tenancy | Thousands of orgs; zero cross-tenant leakage (verified by automated tests) |
| Performance | p95 API < 300 ms for list/detail at 50k units / 500k leads in one org; dashboard < 1 s (cached) |
| Availability | 99.9% target after Phase 10 (multi-AZ) |
| Data integrity | No double booking; no partial financial writes; posted ledgers immutable |
| Security | OWASP ASVS L2; all auth tokens HttpOnly; MFA available |
| Auditability | Every business mutation audited with actor, time, before/after |
| Accessibility | WCAG 2.2 AA for core flows |
| Browsers | Last 2 versions of Chrome, Edge, Safari, Firefox; usable at 360 px width |
| Localisation | English UI first; i18n-ready strings; en-IN number/date formatting |
| Retention / backup | PITR 7–35 days; financial data retention per legal advice |

## 5. Success criteria for the MVP (end of Phase 6)

A new builder can sign up, invite their team, set up a project with towers/floors/units and pricing,
capture and work leads, hold and confirm bookings without double-selling, generate payment
schedules, record payments with receipts, see outstanding dues and a dashboard. All of this is
isolated from every other tenant and all of it is audited.

## 6. Product decisions (2026-12-25)

The product owner delegated these to the architecture team. They can be changed later without
redesign.

### 6.1 Subscription plans (decision PD-1)

Plans are **data, not code**. Platform admins can create or edit plans, prices and limits without
a deployment. Prices below are **indicative placeholders** to be finalised before launch.

| Plan | For | Projects | Users | Storage | Key features | Indicative price |
| --- | --- | --- | --- | --- | --- | --- |
| **Trial** | Every new org, 14 days, no card needed | 2 | 5 | 2 GB | Everything in Growth | Free |
| **Starter** | Small builders | 3 | 10 | 10 GB | Projects, properties, CRM, bookings, payments, receipts, dashboard | ₹4,999 / month |
| **Growth** | Mid-size developers | 15 | 50 | 100 GB | Starter + construction, procurement, inventory, approvals, reports, Tally export | ₹14,999 / month |
| **Enterprise** | Large groups | Unlimited | Unlimited | Custom | Growth + priority support, custom roles at scale, dedicated DB option (future) | Custom quote |

- Yearly billing gets 2 months free (pay for 10 months).
- Limits are enforced on the backend (creating the 4th project on Starter → `PLAN_LIMIT_REACHED`
  with an upgrade prompt). Existing data is **never** deleted or hidden when a limit is exceeded.
- Trial end without payment: 7-day grace period (full access + banner), then **read-only mode**
  (view and export allowed, no new records) until the org pays. Nothing is deleted.

### 6.2 Payment gateway: Razorpay (decision PD-2)

- **Buildora subscriptions (Phase 9):** Razorpay Subscriptions on Buildora's own Razorpay account.
  Webhooks verified with HMAC-SHA256 (`X-Razorpay-Signature`, webhook secret from Secrets
  Manager), processed idempotently by Razorpay event id, and the amount/plan re-checked against
  the DB. The subscription status changes only from verified webhooks, never from the browser's
  "payment success" redirect.
- **Builders collecting money from their customers online (later, Phase 9+, optional):** each
  builder connects **their own** Razorpay account (keys stored encrypted with KMS) to send payment
  links from demand letters. The money goes straight to the builder, not to Buildora. Until then,
  payments are recorded manually (cash, cheque, NEFT/RTGS, UPI reference).

### 6.3 Receipts: PDF, not photos (decision PD-3)

- **Buildora generates every receipt as a PDF** from the payment record. It carries the
  organization's logo, name, address and GSTIN; a gapless receipt number; customer and unit
  details; amount in figures and in words (Indian style: "Twelve Lakh Fifty Thousand Rupees
  Only"); payment mode and reference; and the date. Receipts can be downloaded, emailed to
  the customer and re-printed (marked "DUPLICATE" on reprints).
- **Photos are supporting proof, attached to the payment.** For example, a cheque photo, a UPI
  screenshot or a bank deposit slip can be uploaded and kept as an attachment. They are
  evidence, not the receipt.
- The same PDF engine produces **demand letters, allotment letters and booking forms** (Phase 6).
- PDFs are generated by a background job, stored privately in S3 under the org prefix, and
  are regenerable from the data.

### 6.4 No existing data to migrate (decision PD-4)

- The product owner has no existing data. **Excel/Tally import is not in the MVP**; it moves to
  Phase 8 (units, customers and leads from Excel; opening balances).
- To make the product easy to try, a user can choose **"Try with sample data"** (Phase 6.6,
  decided 2026-12-30): it creates a **separate sample organization** owned by that user, with an
  invented project (64 flats, customers, leads, six months of sales, demands and payments) and a
  "Sample data" banner on every page. Real data is never mixed with it. Removing it means closing
  that organization (hidden and no longer accessible); financial and audit records are never
  deleted, so no protection is loosened for demo data. One open sample per user.

### 6.5 Other defaults

| Topic | Decision |
| --- | --- |
| Sales Executive pricing visibility | See list price and the discount they may offer; **not** internal floor price, cost or margin |
| Discount approval | Configurable approval rules per org; default: any discount > 2% needs Sales Manager approval, > 5% needs Owner/Admin |
| Channel partners (brokers) | MVP: record the partner on a booking. Commission calculation and payout in Phase 7 |
| Organization closure / data retention | 90-day read-only export window after closure; financial records retained 8 years then purged; other data purged after the export window (**pending legal review**) |
| MFA | Optional for all users; Owners prompted to enable it; org can require it for finance and admin roles |
| Language | English UI, Indian number/date formats; Hindi/Gujarati later if customers ask |
