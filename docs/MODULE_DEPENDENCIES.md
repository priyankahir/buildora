# Module Dependencies

Status: **Proposed (Phase 0).** A module may call another module only through that module's
**service interface**, and only in the direction shown. Reverse communication uses domain events.

## 1. Dependency graph

```mermaid
flowchart TD
  core[platform core<br/>config · db · tenant · errors · audit · logger · sequences · events]
  auth[auth] --> core
  orgs[organizations] --> core
  users[users / members] --> orgs
  rbac[roles & permissions] --> orgs
  docs[documents] --> rbac
  notif[notifications & tasks] --> rbac
  appr[approvals] --> rbac
  projects --> rbac
  props[properties] --> projects
  crm[crm / leads] --> projects
  cust[customers] --> rbac
  crm --> cust
  pplan[payment plans] --> projects
  book[bookings] --> props
  book --> cust
  book --> pplan
  book --> appr
  fin[finance / accounting] --> cust
  fin --> appr
  book --> fin
  vend[vendors & contractors] --> rbac
  inv[inventory] --> projects
  proc[procurement] --> vend
  proc --> inv
  proc --> fin
  proc --> appr
  cons[construction] --> projects
  cons --> vend
  cons --> inv
  hr[hr / employees] --> orgs
  legal[legal & compliance] --> projects
  dash[dashboard] -.reads.-> book
  dash -.reads.-> fin
  dash -.reads.-> crm
  rep[reports] -.reads.-> fin
  rep -.reads.-> book
  rep -.reads.-> inv
```

Notes:
- `construction → bookings` coupling (milestone complete → demands) goes through a **domain event**
  (`construction.milestone.completed`) consumed by the payment-plan module. Construction does not
  import bookings.
- `bookings → finance` is a direct call (posting must be in the same transaction as the booking
  change). Finance never imports bookings; it receives a `source` reference.
- **As built (Phase 6.3):** payment plans and bookings live in one module (`modules/bookings`). Bookings
  call CRM directly in the same transaction (`markLeadWon`, `reopenLeadAfterCancellation` reuse
  `closeOutLead` / `autoMoveStatus`) rather than through an event, because the lead change must commit
  with the booking. Inventory calls `expireDueHolds` on unit reads and refuses to delete units with
  booking history; customers refuses to archive a customer with live bookings.
- **Phase 6.4:** `modules/finance` holds the ledger engine (`ledger.ts`: every posting
  goes through it, inside the caller's transaction) plus receivables (demands, payments, receipts) and
  ledger APIs. Finance reads bookings and their schedule; bookings call finance directly in the same
  transaction: a transfer is refused while open demands or uncleared payments exist, and a
  cancellation posts the reversal of unpaid receivables and the refund/cancellation-charge entry.
- Documents, notifications, approvals and audit are cross-cutting services every module may use.
- Dashboard and reports are **read-only consumers** (query services / SQL views). They never write
  business data.

## 2. Build order (matches roadmap)

1. Platform core, auth, organizations, members, RBAC (Phases 1–5)
2. Projects → properties → customers → CRM → payment plans → bookings → finance receivables (Phase 6)
3. Vendors → inventory → procurement → construction → expenses → approvals UI (Phase 7)
4. HR, legal, documents UI, customer portal, reports (Phase 8)
5. Notifications/automation, integrations (Phase 9)

## 3. Domain events (initial list)

| Event | Producer | Consumers |
| --- | --- | --- |
| `member.invited`, `member.joined`, `member.removed` | members | notifications, authz cache |
| `booking.held`, `booking.confirmed`, `booking.cancelled`, `booking.transferred`, `booking.expired` | bookings | notifications, dashboard cache, crm (lead WON) |
| `payment.recorded`, `payment.cleared`, `payment.bounced` | finance | notifications, dashboard cache |
| `construction.milestone.completed` | construction | payment plans (demand batch), notifications |
| `po.approved`, `grn.posted` | procurement | notifications, inventory (via direct call for GRN) |
| `approval.requested`, `approval.decided` | approvals | notifications, owning module |
| `document.scanned` | documents | owning module |

Events are dispatched **after commit** (transactional outbox table `outbox_events` → BullMQ),
so a rolled-back transaction never emits an event.
