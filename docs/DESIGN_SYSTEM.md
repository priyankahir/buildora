# Design System

Status: **Proposed (Phase 0).** Implemented in Phase 3 with Tailwind CSS tokens + shadcn/ui.

## 1. Brand

Buildora should look calm, precise and trustworthy: a tool people use eight hours a day to
manage crores of rupees. It uses emerald and forest greens, never neon.

## 2. Colour tokens

| Token | Value | Use |
| --- | --- | --- |
| `--primary` | `#117C59` | Primary buttons, active nav, links, focus ring |
| `--primary-soft` | `#E8F5EE` | Selected rows, active nav background, subtle highlights |
| `--forest` | `#183B2F` | Sidebar background (optional dark sidebar), headings |
| `--surface` | `#FFFFFF` | Cards, tables, dialogs |
| `--workspace` | `#F7FAF8` | App background |
| `--border` | `#DDE8E1` | Dividers, inputs, table lines |
| `--text` | `#183B2F` | Primary text |
| `--text-muted` | `#718096` | Secondary text, labels, placeholders (check contrast ≥ 4.5:1 for body text; use a darker muted tone for small text if needed) |
| `--success` | `#16A36A` | Paid, available, completed |
| `--warning` | `#D99A36` | On hold, due soon, pending approval |
| `--danger` | `#DC5757` | Overdue, cancelled, destructive actions |
| `--info` | `#4285D4` | Informational badges, links in notifications |

Each status colour has a soft background variant (≈10% tint) for badges. Dark mode is planned:
tokens are defined so a dark palette can be added without touching components.

**Status mapping is fixed across modules** (e.g. AVAILABLE = success, ON_HOLD = warning,
BOOKED = info, SOLD = forest, CANCELLED/OVERDUE = danger), defined once in `StatusBadge`.

## 3. Typography

- Font: **Inter** via `next/font` (self-hosted, no CDN), tabular numerals (`font-variant-numeric: tabular-nums`) in tables and amounts.
- Scale: 12 (caption), 13 (table), 14 (body/default), 16 (section), 20 (page title), 24/30 (dashboard figures).
- Weights: 400 / 500 / 600. No 700+ except large figures.
- Money: right-aligned in tables, `₹ 12,50,000.00` (en-IN grouping), with negative amounts in danger colour and parentheses in financial reports.

## 4. Spacing, radius, elevation

- 4 px base grid; common steps 4/8/12/16/24/32.
- Radius: 6 px inputs/buttons, 8 px cards/dialogs.
- Shadows: one subtle level for popovers/dialogs; cards use borders, not shadows.
- Density: tables default "comfortable" (40 px rows), with a "compact" toggle (32 px) remembered per user.

## 5. Layout

```text
┌ Sidebar (240px, collapsible to 64px) ┬ Header: breadcrumbs · org switcher · project switcher · search (⌘K) · quick create · notifications · profile
│ Dashboard                            ├──────────────────────────────────────────────────────────
│ Projects                             │ PageHeader: title · description · primary action · secondary actions
│ Properties & Inventory               │ Toolbar: search · filters · saved views · column picker · export
│ CRM & Leads                          │ DataTable (server-side pagination/sort/filter)
│ Bookings & Sales                     │ → row click opens DetailsDrawer or detail page
│ Finance & Accounting                 │
│ Construction                         │
│ Inventory & Materials                │
│ Procurement                          │
│ Vendors & Contractors                │
│ HR & Employees                       │
│ Legal & Compliance                   │
│ Reports & Analytics                  │
│ Tasks & Approvals                    │
│ Notifications                        │
│ Roles & Permissions                  │
│ Settings                             │
└──────────────────────────────────────┴──────────────────────────────────────────────────────────
```

- Sidebar items hidden when the user lacks the module's view permission (cosmetic only).
- Mobile (< 768 px): sidebar becomes a sheet, tables switch to card lists for key columns.
- The organization name and logo are always visible in the header, so the user always knows which company they are working in.

## 6. Shared components (Phase 3)

| Component | Purpose |
| --- | --- |
| AppSidebar, AppHeader, Breadcrumbs | Shell |
| OrganizationSwitcher | Lists memberships; switching clears client cache and navigates to `/o/{slug}` |
| ProjectSwitcher | Sets project filter context (stored in URL + Zustand) |
| PageHeader | Title, description, actions |
| StatCard | KPI tile with value, delta, sparkline (optional) |
| DataTable | TanStack Table wrapper: server pagination, sort, filters, column visibility, row selection, sticky header, empty/loading/error states |
| SearchInput, FilterDropdown | Debounced search; multi-select filters synced to URL |
| StatusBadge | Single source of status → colour/label mapping |
| FormField | RHF + Yup field wrapper with label, hint, error, required marker |
| FormDialog, ConfirmationDialog | Create/edit dialogs; destructive confirmation with typed confirmation for critical actions |
| DetailsDrawer | Right-side drawer for quick view |
| Pagination | Cursor and page modes |
| EmptyState, LoadingSkeleton, ErrorState | Standard states with retry and the request id |
| Toast (sonner via shadcn) | Success/error feedback |
| MoneyInput, MoneyText, AreaInput | Decimal-safe inputs (string-based), en-IN formatting |
| Can | Permission-aware rendering (cosmetic) |

## 7. Module page contract

Every module provides: list page (search, filters, sort, pagination, export if permitted) · create
form · edit form · detail view (overview, related records, documents, activity/audit tab) · actions
menu respecting state + permissions · loading, empty, error and no-permission states.

## 8. Motion and accessibility

- Framer Motion only for drawer/dialog entry, list reordering and subtle hover feedback; 150–200 ms;
  respects `prefers-reduced-motion`.
- Keyboard: full keyboard navigation, visible focus ring (primary, 2 px), ⌘K command palette.
- Contrast WCAG AA; status never conveyed by colour alone (icon + label).
- Avoid: gradients, glassmorphism, heavy shadows, oversized cards, random colours.
