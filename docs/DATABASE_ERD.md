# Database ERD

Status: **Proposed (Phase 0).** Diagrams are split by domain for readability. Every
tenant-owned entity also carries `organization_id`, and composite FKs reference
`(organization_id, id)` (see `TENANT_ISOLATION.md` §4.4). Those arrows to `ORGANIZATIONS` are
omitted below except in diagram 1.

## 1. Identity, organization and access control

```mermaid
erDiagram
  USERS ||--o{ USER_SESSIONS : opens
  USER_SESSIONS ||--o{ REFRESH_TOKENS : rotates
  USERS ||--o{ ORGANIZATION_MEMBERS : "belongs via"
  ORGANIZATIONS ||--o{ ORGANIZATION_MEMBERS : has
  ORGANIZATIONS ||--|| ORGANIZATION_SETTINGS : configures
  ORGANIZATIONS ||--o{ ORGANIZATION_SUBSCRIPTIONS : subscribes
  SUBSCRIPTION_PLANS ||--o{ ORGANIZATION_SUBSCRIPTIONS : "plan of"
  ORGANIZATIONS ||--o{ ORGANIZATION_INVITATIONS : sends
  ORGANIZATIONS ||--o{ ROLES : defines
  ROLES ||--o{ ROLE_PERMISSIONS : grants
  PERMISSIONS ||--o{ ROLE_PERMISSIONS : "granted in"
  ORGANIZATION_MEMBERS ||--o{ MEMBER_ROLES : holds
  ROLES ||--o{ MEMBER_ROLES : "assigned as"
  PROJECTS |o--o{ MEMBER_ROLES : "scopes (optional)"
  ORGANIZATIONS ||--o{ BRANCHES : has
  ORGANIZATIONS ||--o{ DEPARTMENTS : has

  USERS {
    uuid id PK
    citext email UK
    text password_hash
    enum status
  }
  ORGANIZATIONS {
    uuid id PK
    citext slug UK
    enum status
  }
  ORGANIZATION_MEMBERS {
    uuid id PK
    uuid organization_id FK
    uuid user_id FK
    enum status
    int authz_version
  }
  ROLES {
    uuid id PK
    uuid organization_id FK
    string name
    bool is_system
  }
  PERMISSIONS {
    string key PK
    string module
  }
  MEMBER_ROLES {
    uuid id PK
    uuid member_id FK
    uuid role_id FK
    uuid project_id FK "nullable"
  }
```

## 2. Projects and property inventory

```mermaid
erDiagram
  PROJECTS ||--o{ PROJECT_PHASES : "divided into"
  PROJECTS ||--o{ PROJECT_MILESTONES : tracks
  PROJECTS ||--o{ PROJECT_MEMBERS : staffed_by
  PROJECT_PHASES ||--o{ BUILDINGS : contains
  BUILDINGS ||--o{ FLOORS : has
  PROJECT_PHASES ||--o{ PROPERTY_UNITS : "plots/villas"
  FLOORS ||--o{ PROPERTY_UNITS : "flats/shops/offices"
  PROPERTY_TYPES ||--o{ PROPERTY_UNITS : classifies
  PROPERTY_UNITS ||--o{ PROPERTY_PRICING : priced_by
  PROPERTY_UNITS |o--o{ PARKING_SPACES : "allotted"
  PROJECTS ||--o{ PARKING_SPACES : has

  PROPERTY_UNITS {
    uuid id PK
    uuid project_id FK
    uuid floor_id FK "nullable"
    string unit_number
    numeric carpet_area
    enum availability_status
    int version
  }
```

## 3. CRM, customers and bookings

```mermaid
erDiagram
  LEAD_SOURCES ||--o{ LEADS : originates
  ORGANIZATION_MEMBERS ||--o{ LEADS : "assigned to"
  LEADS ||--o{ LEAD_ACTIVITIES : logs
  LEADS ||--o{ FOLLOW_UPS : schedules
  LEADS ||--o{ SITE_VISITS : books
  LEADS |o--o| CUSTOMERS : "converts to"
  CUSTOMERS ||--o{ CUSTOMER_KYC : verifies
  CUSTOMERS ||--o{ BOOKINGS : "primary applicant"
  BOOKINGS ||--o{ BOOKING_APPLICANTS : "co-applicants"
  PROPERTY_UNITS ||--o{ BOOKINGS : "booked as (max 1 live)"
  BOOKINGS ||--o{ BOOKING_PRICE_COMPONENTS : snapshots
  PAYMENT_PLANS ||--o{ PAYMENT_PLAN_MILESTONES : defines
  PAYMENT_PLANS |o--o{ BOOKINGS : "applied to"
  BOOKINGS ||--o{ BOOKING_PAYMENT_SCHEDULE : "due as"
  CONSTRUCTION_MILESTONES |o--o{ BOOKING_PAYMENT_SCHEDULE : triggers
  BOOKINGS ||--o| BOOKING_CANCELLATIONS : "cancelled by"
  BOOKINGS ||--o{ BOOKING_TRANSFERS : "transferred by"
  BOOKINGS ||--o{ SALES_COMMISSIONS : earns
  CHANNEL_PARTNERS |o--o{ BOOKINGS : sources

  BOOKINGS {
    uuid id PK
    uuid property_unit_id FK
    uuid customer_id FK
    enum status
    timestamptz hold_expires_at
    numeric agreement_value
  }
```

## 4. Finance

```mermaid
erDiagram
  FISCAL_YEARS ||--o{ JOURNAL_ENTRIES : "period of"
  ACCOUNTS ||--o{ ACCOUNTS : "parent of"
  JOURNAL_ENTRIES ||--|{ JOURNAL_ENTRY_LINES : "balanced lines"
  ACCOUNTS ||--o{ JOURNAL_ENTRY_LINES : "posted to"
  JOURNAL_ENTRIES |o--o| JOURNAL_ENTRIES : "reversal of"
  CUSTOMERS ||--o{ INVOICES : billed
  BOOKINGS ||--o{ INVOICES : "demands for"
  INVOICES ||--|{ INVOICE_ITEMS : contains
  CUSTOMERS ||--o{ PAYMENTS : pays
  PAYMENTS ||--o{ PAYMENT_ALLOCATIONS : "split into"
  INVOICES ||--o{ PAYMENT_ALLOCATIONS : settled_by
  BOOKING_PAYMENT_SCHEDULE ||--o{ PAYMENT_ALLOCATIONS : settled_by
  PAYMENTS ||--o| RECEIPTS : "acknowledged by"
  EXPENSE_CATEGORIES ||--o{ EXPENSES : classifies
  VENDORS ||--o{ VENDOR_BILLS : bills
  VENDORS ||--o{ VENDOR_PAYMENTS : "paid via"
  VENDOR_PAYMENTS ||--o{ VENDOR_PAYMENT_ALLOCATIONS : "split into"
  VENDOR_BILLS ||--o{ VENDOR_PAYMENT_ALLOCATIONS : settled_by

  JOURNAL_ENTRY_LINES {
    uuid id PK
    uuid account_id FK
    numeric debit
    numeric credit
  }
  PAYMENTS {
    uuid id PK
    numeric amount
    string idempotency_key UK
    enum status
  }
```

## 5. Procurement, inventory and construction

```mermaid
erDiagram
  PURCHASE_REQUESTS ||--|{ PURCHASE_REQUEST_ITEMS : lists
  PURCHASE_REQUESTS ||--o{ VENDOR_QUOTATIONS : "quoted by"
  VENDORS ||--o{ VENDOR_QUOTATIONS : submits
  VENDOR_QUOTATIONS |o--o| PURCHASE_ORDERS : "accepted as"
  PURCHASE_ORDERS ||--|{ PURCHASE_ORDER_ITEMS : lists
  PURCHASE_ORDERS ||--o{ GOODS_RECEIPT_NOTES : "received via"
  GOODS_RECEIPT_NOTES ||--|{ GRN_ITEMS : lists
  GRN_ITEMS ||--o| STOCK_TRANSACTIONS : "creates RECEIPT"
  PURCHASE_ORDERS ||--o{ VENDOR_BILLS : "billed against"
  WAREHOUSES ||--o{ STOCK_TRANSACTIONS : records
  INVENTORY_ITEMS ||--o{ STOCK_TRANSACTIONS : moves
  WAREHOUSES ||--o{ STOCK_BALANCES : holds
  INVENTORY_ITEMS ||--o{ STOCK_BALANCES : "balance of"
  MATERIAL_REQUESTS ||--o{ STOCK_TRANSACTIONS : "issued via"
  PROJECTS ||--o{ CONSTRUCTION_MILESTONES : plans
  CONSTRUCTION_MILESTONES ||--o{ CONSTRUCTION_ACTIVITIES : "broken into"
  CONTRACTORS ||--o{ WORK_ORDERS : executes
  CONSTRUCTION_ACTIVITIES ||--o{ WORK_ORDERS : "contracted via"
  PROJECTS ||--o{ DAILY_SITE_REPORTS : records
  DAILY_SITE_REPORTS ||--o{ DSR_MATERIALS : consumes
  CONSTRUCTION_ACTIVITIES ||--o{ QUALITY_INSPECTIONS : "inspected by"
```

## 6. Cross-cutting

```mermaid
erDiagram
  DOCUMENTS ||--o{ DOCUMENT_VERSIONS : versions
  DOCUMENTS ||--o{ DOCUMENT_LINKS : "attached to (entity_type, entity_id)"
  APPROVAL_RULES ||--o{ APPROVAL_REQUESTS : governs
  APPROVAL_REQUESTS ||--o{ APPROVAL_ACTIONS : "decided by"
  ORGANIZATION_MEMBERS ||--o{ NOTIFICATIONS : receives
  ORGANIZATION_MEMBERS ||--o{ TASKS : "assigned"
  ORGANIZATION_MEMBERS ||--o{ AUDIT_LOGS : "actor of"
```

## Why the key relationships exist

| Relationship | Reason |
| --- | --- |
| User ↔ Organization through `organization_members` | One person can work for several builders with different roles; access ends per org without deleting the user |
| Roles on membership, optional project scope | "Sales Executive only on Project Sunrise" without duplicating roles |
| Unit → Floor → Building → Phase → Project (floor/building optional) | Handles towers and plotted developments in one model |
| Booking snapshots price components | Price list changes must never alter a signed deal |
| Schedule rows linked to construction milestones | Construction-linked payment plans common in Indian real estate: a slab completion triggers a customer demand |
| Payment ↔ invoice through allocations | One payment can settle several dues, and one due can be paid in several instalments |
| Journal entry ↔ source document | Every ledger line traces back to the business event that caused it |
| Stock balance ↔ stock transactions | Balance is a cache of the ledger and can always be recomputed and audited |
