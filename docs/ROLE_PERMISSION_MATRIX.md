# Role & Permission Matrix

Status: **Implemented (Phase 5, 2026-12-25); project-scoped grants implemented in Phase 6.1**
(Settings → Members → Project access; `PUT /organization/members/{id}/project-roles`). Role editor: Settings → Roles & permissions (`/organization/roles` API).
The permission cache is in-process and version-keyed (not Redis), see `TENANT_ISOLATION.md` §3.2.

## 1. Model

- **Permissions** are defined in code (`packages/shared/permissions.ts`) and seeded into the
  `permissions` table. Key format: `module.resource.action`. Organizations cannot invent
  permissions, only combine them into roles.
- **Roles** belong to an organization. Each new org receives copies of the system role
  templates below (`is_system = true`). Owners/Admins can create custom roles and edit
  non-Owner system roles.
- **Grants** (`member_roles`) attach a role to a membership, either **org-wide** or **scoped to
  one project**. A user's effective permissions in a request =
  union(org-wide roles) ∪ union(roles scoped to the project being accessed).
- **Data scope**: some resources have `view_own` vs `view_all` (leads, follow-ups, tasks).
  `_own` = assigned to me or created by me.
- Resolution is cached per `(user, org, authz_version)` in Redis; see `TENANT_ISOLATION.md` §3.2.
- **Super Admin** is a Buildora platform staff role, not an org role (decision D-8).

## 2. Permission catalogue (initial)

| Module | Permissions |
| --- | --- |
| Organization | `org.settings.view`, `org.settings.manage`, `org.billing.manage`, `org.member.view`, `org.member.invite`, `org.member.manage`, `org.role.view`, `org.role.manage`, `org.audit.view`, `org.branch.manage`, `org.member.impersonate` (Owner only — not in the Admin template: "View as" another member, read-only, needs MFA) |
| Projects | `project.view`, `project.create`, `project.edit`, `project.archive`, `project.team.manage`, `project.document.manage` |
| Properties | `property.view`, `property.create`, `property.edit`, `property.delete`, `property.pricing.view`, `property.pricing.edit`, `property.block` (management hold), `property.export` |
| CRM | `crm.lead.view_own`, `crm.lead.view_all`, `crm.lead.create`, `crm.lead.edit`, `crm.lead.assign`, `crm.lead.delete`, `crm.lead.import`, `crm.lead.export`, `crm.site_visit.manage`, `crm.settings.manage` |
| Customers | `customer.view`, `customer.create`, `customer.edit`, `customer.kyc.view`, `customer.export` |
| Bookings | `booking.view`, `booking.hold`, `booking.confirm`, `booking.approve`, `booking.cancel`, `booking.cancel_registered`, `booking.transfer`, `booking.discount.approve`, `booking.export`, `payment_plan.manage` |
| Finance | `finance.invoice.view`, `finance.invoice.create`, `finance.invoice.issue`, `finance.invoice.cancel`, `finance.payment.view`, `finance.payment.record`, `finance.payment.reverse`, `finance.receipt.issue`, `finance.expense.view`, `finance.expense.create`, `finance.expense.approve`, `finance.expense.reimburse`, `finance.bill.view`, `finance.bill.create`, `finance.bill.approve`, `finance.bill.cancel`, `finance.vendor_payment.view`, `finance.vendor_payment.create`, `finance.vendor_payment.approve`, `finance.vendor_payment.pay`, `finance.vendor_payment.reverse`, `finance.journal.view`, `finance.journal.create`, `finance.journal.post`, `finance.journal.reverse`, `finance.account.manage`, `finance.period.close`, `finance.report.view`, `finance.export` |
| Procurement | `procurement.request.view`, `procurement.request.create`, `procurement.request.approve`, `procurement.quotation.manage`, `procurement.po.view`, `procurement.po.create`, `procurement.po.approve`, `procurement.po.cancel`, `procurement.grn.create` |
| Inventory | `inventory.view`, `inventory.item.manage`, `inventory.stock.issue`, `inventory.stock.transfer`, `inventory.stock.adjust`, `inventory.adjust.approve`, `inventory.warehouse.manage` |
| Construction | `construction.view`, `construction.plan.manage`, `construction.work_order.manage`, `construction.dsr.create`, `construction.dsr.approve`, `construction.inspection.manage`, `construction.progress.update` |
| Vendors | `vendor.view`, `vendor.manage`, `contractor.view`, `contractor.manage`, `vendor.bank.approve` (sensitive) |
| HR | `hr.employee.view`, `hr.employee.manage`, `hr.leave.apply`, `hr.leave.approve`, `hr.attendance.manage` |
| Legal | `legal.view`, `legal.manage` |
| Documents | `document.view`, `document.upload`, `document.delete` |
| Reports | `report.view`, `report.export` |
| Tasks & approvals | `task.view_own`, `task.view_all`, `task.manage`, `approval.act` (approvals also check rule-specific approver lists) |

`delete` permissions only apply where the deletion policy allows it (`DATABASE_SCHEMA.md` §7).

## 3. Default role templates

Legend: **M** manage (all actions in module) · **A** approve + all below · **C** create/edit
· **V** view · **O** own records only · **–** none · **E** includes export.

| Module | Owner | Admin | Project Mgr | Sales Mgr | Sales Exec | Finance Mgr | Accountant | Construction Mgr | Procurement Mgr | Inventory Mgr | HR Mgr | Employee | Read Only |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Org settings / members / roles | M | M (not Owner grants, not billing) | V members | V members | – | V | – | V members | V members | V members | V members | – | – |
| Billing / subscription | M | – | – | – | – | – | – | – | – | – | – | – | – |
| Audit log | V | V | – | – | – | V (finance) | – | – | – | – | – | – | – |
| Projects | M | M | M (assigned) | V | V (assigned) | V | V | V (assigned) | V | V | – | V (assigned) | V |
| Properties & pricing | M | M | C | C, pricing V, block | V | V, pricing V | V | V | – | – | – | – | V |
| CRM leads | M | M | V all | A all, assign, E | C own | – | – | – | – | – | – | – | V all |
| Customers (KYC) | M | M | V | C + KYC | C (own bookings) | V + KYC | V | – | – | – | – | – | V (masked) |
| Bookings | M | M | V | A (confirm, cancel, transfer, discount ≤ limit), E | hold, confirm request | V, cancel approve (refund) | V | – | – | – | – | – | V |
| Finance invoices / payments | M | M | V (project) | V | V (own customers) | A (post, reverse, period close), E | C (record, issue, draft journals) | – | – | – | – | – | V |
| Expenses | M | M | C (project) | – | – | A | C | C (site) | C | – | – | C (own) | V |
| Procurement | M | M | A (project) | – | – | V | V | C requests | A | C requests, receive goods | – | C requests (own) | V |
| Inventory | M | M | V | – | – | V | V | issue | V | A (adjust approve) | – | – | V |
| Construction | M | M | A | – | – | – | – | A | – | – | – | C DSR (assigned) | V |
| Vendors / contractors | M | M | V | – | – | V | V | V | M | V | – | – | V |
| HR | M | M | – | – | – | – | – | – | – | – | M | leave apply (self) | – |
| Legal & compliance | M | M | V | – | – | V | – | V | – | – | – | – | V |
| Documents | M | M | C (project) | C | C (own) | C | C | C | C | C | C (HR) | V (assigned) | V |
| Reports | M, E | M, E | V (project), E | V sales, E | V own | V finance, E | V finance | V construction | V procurement | V inventory | V HR | – | V |

Notes:
- "assigned" = the grant is project-scoped, or the user is on the project team.
- Read Only never gets export, KYC unmasked, or audit log access.
- Segregation of duties default: the user who records a payment reversal or posts a manual journal
  cannot approve it (org setting, on by default for Finance Mgr/Accountant).
- Payables & expenses (Phase 7.5), all organization-wide: the Accountant enters bills
  (`finance.bill.create`), prepares vendor payments and marks approved ones paid
  (`finance.vendor_payment.create|pay`) and reimburses claims (`finance.expense.reimburse`); the
  Finance Manager also approves bills, payments and claims, cancels bills and reverses payments
  (all sensitive). Approvals follow the rules or the type's approve key and never go to the author;
  a payment is reversed by someone other than the person who marked it paid, and a claim is
  reimbursed by someone other than the claimant (service checks and CHECKs). Every role with
  `finance.expense.create` (Employee included) submits claims and sees only their own;
  `finance.expense.view|approve|reimburse` sees everyone's (Project Manager and Construction
  Manager hold `finance.expense.view`). **Template changes:** Accountant gains
  `finance.expense.reimburse`, `finance.bill.view|create` and
  `finance.vendor_payment.view|create|pay`; Procurement Manager gains `finance.bill.view` (sees the
  bills on its orders). New organizations only; the migration grants the ten new permissions to
  existing Owner roles, and other existing roles can add them in Roles & Permissions.
- Purchasing (Phase 7.4): purchase requests follow their project (`procurement.request.*` may be
  held for one project); quotations, orders and receipts are organization-wide. Requests are approved
  with `procurement.request.approve` (Project Manager for their project), orders with
  `procurement.po.approve` (sensitive; Project Manager for their project, Procurement Manager, Owner,
  Admin) unless an approval rule says otherwise — never by their author. Procurement Manager records
  quotations, raises, sends, cancels and closes orders and may also receive goods. **Template
  change:** Inventory Manager now also has `procurement.po.view` and `procurement.grn.create` (the
  store receives the goods). This applies to organizations created from now on; existing
  organizations keep their roles and can add the two permissions in Roles & Permissions.
- Approvals (Phase 7.3): `approval.act` (already in the staff templates; not in Sales Executive,
  Accountant, Employee or Read Only) is needed to decide any step. Which steps a member may decide follows the
  approval rules: a step names a role, held organization-wide or for the document's project. Without
  a rule the type's approve permission decides (`inventory.adjust.approve`, `procurement.*.approve`).
  Approval rules are kept with `org.settings.manage` (Owner, Admin) and read with `org.settings.view`.
  No new permissions and no role changes in this slice.
- Stock (Phase 7.2): all `inventory.*` permissions are organization-wide. Inventory Manager has all
  of them (including `inventory.adjust.approve`, but never for their own request: a second person is
  needed); Construction Manager may issue and return; Project Manager, Finance Manager, Accountant
  and Procurement Manager view. No new permissions and no role changes in this slice.
- Vendor bank accounts (Phase 7.1): `vendor.bank.approve` (approve a new or changed account, view the
  full number) is held by Owner, Admin and Finance Manager — not by Procurement Manager, who manages
  vendors: whoever enters an account never approves it. Organizations that existed before Phase 7.1
  got it on their Owner role only (migration `20261231090000_vendors_contractors`); give it to other
  roles in Roles & Permissions.
- The exact matrix lives as data in `packages/shared/roles.ts`. Test AC-01 generates route × role
  tests from it, so this document and the code are checked against each other.

## 4. Decisions (2026-12-25)

1. Sales Executives see list price and their allowed discount only. Internal floor price, cost
   and margin need `property.pricing.view` (managers and finance).
2. Discount approval uses configurable approval rules per org. Default: > 2% → Sales Manager,
   > 5% → Owner/Admin.
3. Channel partner logins: not planned. Partners are records only (commissions in Phase 7).
