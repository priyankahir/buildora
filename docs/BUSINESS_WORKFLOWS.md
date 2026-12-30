# Business Workflows

Status: **Proposed (Phase 0).** Each workflow is a state machine owned by one service. Only that
service changes the status. Every transition runs in one DB transaction, writes an audit record,
and emits a domain event (for notifications, dashboards and search).

---

## 1. Lead → booking → customer account

```mermaid
flowchart LR
  L[Lead created] --> AS[Assigned] --> FU[Follow-ups] --> SV[Site visit] --> SEL[Unit selected]
  SEL --> AV{Available?}
  AV -- no --> SEL
  AV -- yes --> H[Hold / temporary reservation]
  H --> C[Booking confirmed] --> PS[Payment schedule generated] --> AG[Agreement tracked] --> CA[Customer account active]
```

### 1.1 Lead states
`NEW → CONTACTED → QUALIFIED → SITE_VISIT_SCHEDULED → SITE_VISIT_DONE → NEGOTIATION → WON | LOST`
(`LOST` requires a reason; `WON` happens automatically when a booking is confirmed for the lead's customer.)

- **Duplicate detection**: on create/import, normalise phone (E.164) and email and search
  within the org. Show possible duplicates; the user merges or proceeds. Not a hard block,
  because family members share phones.
- **Assignment**: manual, or round-robin by project/team (Phase 9 automation). Reassignment is audited.
  The previous owner's pending follow-ups move with the lead (to the new owner, or to the person
  who unassigned it), so reminders are never left with someone who can no longer see the lead.
- **Closing a lead**: marking it LOST (or deleting it) cancels its pending follow-ups and scheduled
  site visits, so overdue counts stay true. A WON lead is read-only.
- **Conversion**: a lead converts to a customer (creating a new one or linking an existing one) at
  hold time, or earlier if the user chooses.

### 1.2 Unit availability (derived from bookings + management actions)

| Status | Set by |
| --- | --- |
| AVAILABLE | Default; after cancellation/expiry |
| BLOCKED | Management hold (`property.block`), e.g. reserved for owner/landowner share |
| ON_HOLD | Booking in ON_HOLD |
| BOOKED | Booking CONFIRMED / AGREEMENT_SIGNED |
| SOLD | Booking REGISTERED |
| NOT_FOR_SALE | Configuration |

### 1.3 Booking state machine

```mermaid
stateDiagram-v2
  [*] --> ON_HOLD: hold (booking.hold)
  ON_HOLD --> EXPIRED: hold_expires_at passed (sweeper / lazy)
  ON_HOLD --> CANCELLED: released by user
  ON_HOLD --> PENDING_APPROVAL: confirm, approval rule matches (e.g. discount)
  ON_HOLD --> CONFIRMED: confirm (booking.confirm) + booking amount recorded or waived
  PENDING_APPROVAL --> CONFIRMED: approved (booking.approve)
  PENDING_APPROVAL --> CANCELLED: rejected
  CONFIRMED --> AGREEMENT_SIGNED: agreement executed (doc uploaded)
  AGREEMENT_SIGNED --> REGISTERED: sale deed registered
  CONFIRMED --> CANCELLED: cancel (booking.cancel) + cancellation record
  AGREEMENT_SIGNED --> CANCELLED: cancel + approval
  REGISTERED --> CANCELLED: booking.cancel_registered + approval (rare)
  CONFIRMED --> TRANSFERRED: transfer (new owner, same unit)
  AGREEMENT_SIGNED --> TRANSFERRED: transfer
  TRANSFERRED --> [*]
  EXPIRED --> [*]
  CANCELLED --> [*]
```

Transfer note: the transfer records the ownership change in `booking_transfers` and moves the
booking's current applicant. Depending on legal practice it either keeps the booking row
(status returns to its prior live state) or closes it as TRANSFERRED and opens a successor
booking. **Recommendation: successor booking** linked by `transferred_from_booking_id`, so every
booking has one owner history. The partial unique index treats TRANSFERRED as not live, so
the successor can be created in the same transaction.

Rules (all enforced in the service, with the DB index as the final guard):
- Hold: algorithm in `DATABASE_SCHEMA.md` §8. Hold duration comes from org settings (default 24 h).
- Confirm: re-lock the unit and booking; the hold must not be expired; price components are
  snapshotted; the payment schedule is generated from the plan; the unit becomes BOOKED;
  the lead becomes WON.
- Cancel: compute refund = paid − deductions (per org cancellation policy); this creates a
  refund payable and the journal entries on approval. Finalised payments are **reversed**,
  not deleted. The unit returns to AVAILABLE.
- Every transition writes `audit_logs` and notifies the assigned sales member.
- The payment status is validated before AGREEMENT_SIGNED (configurable minimum % paid).

**As built in Phase 6.3:**
- **Hold**: a customer (not archived) is required; optionally the lead it came from (it must be
  converted to that customer). The hold lasts the organization's hold time (default 24 h).
- **Release vs cancel**: a hold that will not become a sale is *released* (ON_HOLD → CANCELLED,
  unit AVAILABLE). *Cancel* is only for sold bookings (CONFIRMED, AGREEMENT_SIGNED, REGISTERED;
  REGISTERED needs `booking.cancel_registered`).
- **Confirm**: the price is frozen from the unit as it is at that moment (base price + charges,
  discount on the base price only, GST per line), the instalments are copied from the chosen
  payment plan, co-applicants and the booking amount received are recorded.
- **Approval** is needed when any of these apply (the reasons are shown before confirming):
  the organization requires approval for every booking (`booking_requires_approval`); a discount
  is given by someone without `booking.discount.approve`; the discounted base price is below the
  unit's internal minimum price (the minimum itself is never shown). Approving such a price needs
  `booking.discount.approve`. **Four-eyes**: the member who sent the booking for approval cannot
  decide it. Rejection needs a reason and frees the unit.
- On CONFIRMED: instalment due dates count from the confirmation day (organization time zone;
  "on reaching a stage" instalments get a date later), the unit becomes BOOKED, and the lead
  becomes WON (its pending follow-ups and scheduled visits are cancelled).
- **Agreement signed / registered** record their date (not in the future; registration not before
  the agreement) and number. Registration marks the unit SOLD. Document uploads arrive with the
  document module; the minimum-%-paid check before AGREEMENT_SIGNED arrives with payments (6.4).
- **Cancel** records amount paid, deduction (≤ amount paid) and refund = paid − deduction. The
  refund payment and journal entries are created by finance in 6.4. The unit returns to AVAILABLE,
  unpaid instalments are cancelled, and a WON lead goes back to NEGOTIATION (unless another sale
  still comes from it).
- **Transfer** follows the successor-booking recommendation above (fee and reason recorded; open
  instalments move to the new owner, paid ones stay on the old booking).
- **Expiry** is lazy until the job queue exists: whenever bookings or units are read, holds whose
  time ran out are expired (actor "System"). Notifications arrive with the notifications module.

## 2. Payment schedule and demands

```mermaid
flowchart LR
  BC[Booking confirmed] --> GEN[Schedule rows from plan]
  CM[Construction milestone completed] --> DUE[Linked rows become DUE]
  T[Date-based rows reach due date] --> DUE
  DUE --> DN[Demand / invoice issued] --> PAY[Payment recorded] --> ALLOC[Allocated] --> RC[Receipt] --> GL[Journal posted] --> OB[Outstanding updated]
```

Schedule row states: `PENDING → DEMANDED → PARTIALLY_PAID → PAID` (or `WAIVED` with approval).
Overdue = DEMANDED/PARTIALLY_PAID past `due_date`. Interest on delay is a configurable rule,
off by default and pending legal/finance review.

## 3. Finance

### 3.1 Invoice
`DRAFT → ISSUED → PARTIALLY_PAID → PAID`, `ISSUED → CANCELLED` (only if no allocations; else a
credit note). Issuing assigns the gapless number and posts **Dr Customer receivable / Cr Revenue
(or Customer advance, per accounting policy) + tax liabilities**.

> Revenue recognition for under-construction real estate (Ind AS 115, percentage-of-completion vs
> completed-contract) is an **accounting policy decision for the customer's CA**. Buildora defaults to
> recording customer receipts against **customer advances** and provides a configurable posting
> map. No compliance claim is made.

### 3.2 Payment
`RECORDED → CLEARED → (BOUNCED | REVERSED)`. Cheques start RECORDED and clear on the bank date;
UPI/NEFT can be recorded as CLEARED directly. Algorithm: `DATABASE_SCHEMA.md` §9.
- BOUNCED: allocations reversed, schedule rows reopened, a bounce charge is optional, and the
  customer is notified.
- REVERSED: requires `finance.payment.reverse`, a reason and (by default) a second person's approval.
  It creates a reversing journal entry.

### 3.3 Journal entry
`DRAFT → POSTED → REVERSED`. POSTED is immutable (DB trigger). REVERSED = a new mirror entry links
to the original.

### 3.5 Receivables and the ledger as built in Phase 6.4

**Demands.** A demand is raised for one or more instalments of a sold booking (CONFIRMED,
AGREEMENT_SIGNED, REGISTERED) that are not yet demanded. `DRAFT → ISSUED → PARTIALLY_PAID → PAID`;
`DRAFT | ISSUED → CANCELLED` only while no active allocation exists. Issuing assigns `DN-…`, moves its
instalments to DEMANDED and posts the entry below; cancelling an issued demand reverses that entry and
returns its instalments to PENDING. Overdue = ISSUED/PARTIALLY_PAID past the due date.

**Payments.** `RECORDED → CLEARED → (BOUNCED | REVERSED)`, `RECORDED → BOUNCED`. Cheques always start
RECORDED; every other mode defaults to CLEARED. Recording needs an `Idempotency-Key`, so a retried
request never records the money twice. Money is applied to the booking's demands as given, or oldest
due first; anything left over stays an unallocated receipt of the booking. A receipt (`RCT-…`) is issued
automatically when the payment clears. BOUNCED and REVERSED mark allocations reversed (never deleted),
reopen demands and instalments, and reverse the clearing entry. Reversal needs
`finance.payment.reverse`, a reason, and someone other than the member who recorded the payment.

**Posting map** (system accounts in `packages/shared/src/finance.ts`):

| Event | Debit | Credit |
| --- | --- | --- |
| Demand issued | Customer receivables (total) | Customer advances (net) + GST payable (GST) |
| Payment cleared | Bank / cash account (amount) | Customer receivables (allocated part) + Unallocated customer receipts (rest) |
| Demand cancelled / payment bounced or reversed | mirror of the original entry (reversal) | |
| Booking cancelled — unpaid part of open demands | Customer advances (unpaid net) + GST payable (unpaid GST) | Customer receivables (unpaid total) |
| Booking cancelled — money paid | Customer advances (paid net) + GST payable (paid GST) + Unallocated customer receipts (not applied to demands) | Refunds payable (paid − deduction) + Cancellation charges (deduction) |

Paid and unpaid shares of a partly paid demand are split in proportion to its net and GST amounts.
The GST treatment of cancellations and the timing of revenue recognition stay accounting-policy
decisions for the customer's CA (see the note in §3.1); manual journals cover adjustments.

**Bookings.** A transfer is refused while the booking has open (issued, unpaid) demands or uncleared
payments. Cancellation is refused while cheques await clearance; otherwise it posts the two entries
above in the same transaction. "Amount paid" is every cleared payment of the booking, including money
not yet applied to a demand; the deduction cannot exceed it, and the refund is recorded as payable
(paying it out is a later step).

**Manual journals.** Drafts (`finance.journal.create`) are posted by `finance.journal.post` — by
someone other than the member who drafted it — and corrected only by reversal
(`finance.journal.reverse`). Closing a fiscal year (`finance.period.close`) blocks all postings dated
in it.

**Receipts and letters (Phase 6.5).** A cleared payment's receipt can be downloaded or emailed
as a PDF. The very first copy is the ORIGINAL; every later download or email is marked DUPLICATE,
and every copy is logged with who made it. If the payment later bounces or is reversed, the receipt
still prints, marked VOID, and can no longer be emailed. Issued demands have a demand letter (with
the organization's bank details), sold bookings an allotment letter, and every real booking a
booking form for the customer to sign. All of them carry the organization's letterhead
(Settings → Letterhead & bank details).

**Payment proofs.** A cheque photo, UPI screenshot or deposit slip can be attached to a payment as
supporting evidence (not the receipt). Members who can record payments upload and delete them;
members who can view payments can open them.

### 3.4 Expense claims (built in Phase 7.5)
A staff member claims back money spent for work (`EXP-00001`): title, project (optional), and
expenses with a date (not in the future), category (travel, local conveyance, fuel, lodging, food,
site expense, communication, office supplies, other), description and amount. Receipts are attached
on the claim's page while it waits. `PENDING_APPROVAL → APPROVED → REIMBURSED` (or `REJECTED`; the
claimant may withdraw it while it waits). It goes through the approvals engine (§7; default step
`finance.expense.approve`, never the claimant). Approval posts Dr the category's expense account
(Travel, Site expenses or General expenses) / Cr Staff reimbursements payable; reimbursement, by
someone other than the claimant with `finance.expense.reimburse`, posts Dr Staff reimbursements
payable / Cr the bank or cash account. Staff see only their own claims; finance (view, approve or
reimburse) sees all.

## 4. Procurement → inventory → payables

```mermaid
flowchart LR
  MR[Material / purchase request] --> AP1{Manager approval}
  AP1 -- rejected --> X[Closed]
  AP1 -- approved --> Q[Vendor quotations] --> CMP[Comparison + selection] --> PO[Purchase order]
  PO --> AP2{PO approval by amount}
  AP2 --> SENT[PO issued to vendor] --> GRN[Goods receipt note]
  GRN --> STK[Stock RECEIPT transactions] --> BILL[Vendor bill matched to PO + GRN] --> VP[Vendor payment]
```

Built in Phase 7.4 (`modules/procurement`, screens under **Procurement**):

- **Purchase request (PR-00001)**: a store or site asks for items (quantity, optional expected rate)
  for a store; a site store's project is used, a central store may name a project or none (general
  stock). It goes straight to the approvals engine (§7; default step `procurement.request.approve`
  in the request's project), valued at quantity × expected rate.
  `PENDING_APPROVAL → APPROVED | REJECTED`; the requester may withdraw it while it waits
  (`CANCELLED`); an approved request is `CLOSED` with a reason when nothing more will be ordered.
- **Quotations (QT-00001)** are recorded against an approved request: supplier (must be an active
  *supplier* vendor), date (not in the future), valid until, delivery days, and a rate + GST slab
  (0/5/12/18/28 %) for each item quoted. The request page compares them side by side per item and
  marks the lowest rate before GST ("Lowest rate", in words). `ACTIVE → ORDERED` when an order is
  raised from it, or `CANCELLED`.
- **Purchase order (PO-00001)**: raised from an approved request, from a chosen quotation (its
  supplier; only items it quoted) or directly. Quantity per item ≤ what is still to be ordered
  (open orders count their full quantity, a closed order only what it received). Totals per line:
  taxable value = quantity × rate, GST = taxable × rate %, rounded half-up to paise; the approval
  rule uses the total with GST. `PENDING_APPROVAL → APPROVED | REJECTED`; the author may withdraw it
  while it waits. An approved order is printed as a PDF, **marked as sent** once (`issuedAt`), and
  `CANCELLED` with a reason while nothing has arrived. Receipts move it to `PARTIALLY_RECEIVED` and
  `RECEIVED`; a partly received order may be `CLOSED` with a reason (the rest can be ordered again).
- **Goods receipt (GRN-00001)**: against an approved, open order, into the order's store. Per line:
  accepted quantity (≤ still due) goes into stock **at the order rate before GST** (a RECEIPT stock
  document with IN moves, same transaction); rejected quantity is recorded only (not stocked, still
  owed by the supplier). Date between the order date and today. A receipt that only rejects goods
  leaves the order's status as it was.
- GRNs change stock only; the ledger entry for purchased goods is made by the vendor bill (below).

Built in Phase 7.5 (`modules/payables`, screens under **Finance → Bills / Vendor payments**):

- **Vendor bill against an order (BILL-00001)** — the three-way match. From the purchase order page
  ("Record bill"): per order line, quantity ≤ accepted on receipts − already billed (bills waiting
  for approval count as billed). The supplier's invoice number is unique per vendor. At the order's
  rate and GST the bill is **posted at once**: Dr Materials inventory (quantity × order rate), Dr GST
  input credit, Cr Vendors payable (total − TDS), Cr TDS payable. A different rate or GST slab sends it
  for approval (§7; default step `finance.bill.approve`); on approval the difference to the order
  rate goes to Purchase price variance. The ledger date is the invoice date.
- **Direct bill** (services, rent, utilities; no order): lines go to active expense accounts, always
  approved first.
- **TDS**: a bill may carry a section (194C, 194J, 194I, 194H, 194Q, other) and a rate (≤ 30 %) on
  the value before GST. The vendor is owed the total minus TDS; the TDS sits in TDS payable until it
  is deposited (TDS deposits and returns are outside Buildora for now).
- Bill states: `PENDING_APPROVAL → POSTED → PARTIALLY_PAID → PAID`, or `REJECTED`, withdrawn
  (`CANCELLED`) by its author while waiting, or `CANCELLED` with a reason (a reversing entry) while
  posted, unpaid and not in any payment — what it billed can then be billed again.
- **Vendor payment (VPAY-00001)**: one vendor, one or more of its payable bills, an amount per bill
  (≤ what is left to pay; amounts in a payment not yet paid are held), a mode and the bank or cash
  account it leaves from. Bank transfers (NEFT/RTGS/IMPS) go only to the vendor's **ACTIVE** bank
  account (§7.1). Prepared once per Idempotency-Key. `PENDING_APPROVAL → APPROVED → PAID`
  (approval default step `finance.vendor_payment.approve`); approved but not sent may be
  `CANCELLED`. **Mark as paid** (date + UTR/cheque number, not needed for cash) posts Dr Vendors
  payable / Cr bank and updates the bills. A paid payment is `REVERSED` (reversing entry, bills
  payable again) only by someone other than the person who marked it paid.
- **Vendors & contractors (Phase 7.1).** One list: each vendor is a supplier, a contractor or both.
  Archived, never deleted. **Bank account:** someone who manages the vendor enters it → it waits
  (`PENDING`) → someone else with `vendor.bank.approve` checks it against a cancelled cheque or bank
  letter and approves (`ACTIVE`, the previous account becomes `REPLACED`) or rejects it with a
  reason; the person who entered it may withdraw it while it waits. Vendor payments (7.5) may only go
  to the `ACTIVE` account.

## 5. Inventory

Built in Phase 7.2 (`modules/stock`, screens under **Inventory & materials**):

- **Items** (cement, steel, sand …) with a unit and an optional reorder level ("Low stock" when the
  total across stores falls to it). **Warehouses**: central stores serve any project; a **site
  store** belongs to one project and issues only to it.
- **Movements** (stock documents, numbered per type, one or more lines):
  - **Issue to site** (ISS): store → project. Posted at once at the store's average cost.
  - **Return from site** (RET): project → the store it came from, at most what was issued there,
    valued at what the project was charged (so its net consumption stays right).
  - **Transfer** (TRF): store → store, out and in together at the same value.
  - **Adjustment** (ADJ): opening stock, a count difference, damage. Goes through the approvals
    engine (§7, since 7.3); IN lines carry a rate, OUT lines are valued at the average cost on
    approval. The requester may withdraw it; a rejection needs a reason.
  - **Goods receipt** (GRN): posted from a purchase order (§4, since 7.4), at the order rate; the
    movement page links the order, supplier and delivery note and shows rejected quantities.
- Every posting locks the (warehouse, item) balance rows in a fixed order, writes append-only
  `stock_transactions` and updates `stock_balances` in the same transaction. Stock never goes
  negative (an organization setting to allow it may come later). Taking the whole quantity takes
  the whole value, so no rounding crumbs are left.
- Valuation: weighted average cost per warehouse. FIFO later if needed. Purchases reach the general
  ledger through vendor bills (Materials inventory, 7.5); issues to sites are not posted to the
  ledger yet (project material cost comes from the consumption report).
- Reports: stock in hand per store, item ledger (balance after each movement), project consumption
  (issued − returned, with value).

## 6. Construction

```mermaid
flowchart LR
  P[Project] --> MS[Milestones] --> ACT[Activities] --> WO[Work orders to contractors]
  ACT --> MAT[Material allocation / requests]
  WO --> DSR[Daily site reports: labour, materials, progress, photos, issues]
  DSR --> PRG[Progress % per activity] --> QI[Quality inspection] --> DONE[Milestone complete]
  DONE --> DEM[Linked payment schedule rows become due]
```

- Milestone: `PLANNED → IN_PROGRESS → INSPECTION → COMPLETED` (inspection failure sends it back to IN_PROGRESS).
- Completion requires `construction.progress.update` + a passed inspection (configurable). Completing a
  milestone linked to payment plans **creates a demand batch for review**. It does not
  auto-send demands to customers; a user releases the batch.
- DSR: `DRAFT → SUBMITTED → APPROVED`. Approved DSRs are immutable; corrections are new entries.

## 7. Approvals engine (shared)

Built in Phase 7.3 (`modules/approvals`, screens **Approvals** and **Settings → Approval rules**).
Used by stock adjustments, purchase requests and orders (7.4), and vendor bills, vendor payments and
expense claims (7.5). Booking
approvals, vendor bank accounts and payment reversals keep their own four-eyes checks.

```mermaid
flowchart LR
  D[Document sent for approval] --> M{Matching rule?}
  M -- yes --> S[Steps copied from the rule: role 1 → role 2 …]
  M -- no --> DF[One step: anyone with the approve permission]
  S --> P[Current step PENDING, later steps WAITING]
  DF --> P
  P -- approve, not last --> P
  P -- approve last step --> A[APPROVED → document completes]
  P -- reject with reason --> R[REJECTED → document rejected]
  P -- requester withdraws --> C[CANCELLED]
```

- **Rules** (Settings → Approval rules, `org.settings.manage`): per document type, from an amount
  (0 = any), for one project or all projects, with 1–5 ordered steps, each a role. A project rule
  beats an all-projects rule; then the highest amount not above the document's value applies.
  Without a rule, one person with the type's approve permission decides (works out of the box).
- **Who may decide a step**: a member holding the step's role, organization-wide or for the
  document's project, who also has `approval.act`. Never the requester; one person decides at most
  one step of a request (service check and database triggers).
- Steps are copied into the request when it opens, so editing or archiving a rule changes only
  later documents. Decided requests and steps never change (triggers).
- A rejection needs a reason and ends the request; the document becomes REJECTED with that reason.
- **Inbox**: *Waiting for me* (what I may decide now), *Requested by me*, and *All* for settings
  managers. Opening a row goes to the document, where the steps and the Approve/Reject buttons are.
- Lock order: the approval request first, then the document (decision and withdrawal alike).
- Later: specific members as approvers, conditions beyond amount and project, reminders and
  notifications, delegation while away.

## 8. Organization onboarding

Register → verify email → create organization (slug, legal details, currency/time zone/fiscal year)
→ system roles + default chart of accounts + document sequences + default lead sources/property
types seeded **in one transaction** → creator becomes Owner → invite members (email token, roles,
optional project scopes) → invitees accept (existing user: just join; new user: set password).

## 9. Sample data ("Try with sample data", Phase 6.6)

1. From the workspace picker or the organization menu the user chooses **Try with sample data**.
2. The server creates a new organization named "Sample: Green Meadows Developers" (slug
   `sample-…`), marked `is_sample`, with the user as Owner — the normal onboarding transaction.
3. Acting as that owner, it fills the organization through the same services the screens use:
   project Green Meadows (towers A and B, 64 flats), a 10-40-50 payment plan, twelve customers,
   ten sales spread over the last six months, two live holds, demands and NEFT payments (some paid,
   some part paid, some overdue) and ten leads with follow-ups. Sales and leads are then moved back
   to their (invented) dates; everything else, including ledger postings and numbering, is exactly
   what the services produce. Names are invented; e-mails use `example.com`.
4. The dashboard opens with a "Sample data" banner on every page.
5. **Close sample** (owners/admins) sets the organization to `CLOSED`: it disappears from the
   workspace list and cannot be opened. Nothing is deleted. The user may create a fresh sample later.
   Only one sample per user is open at a time; asking again opens the existing one.
