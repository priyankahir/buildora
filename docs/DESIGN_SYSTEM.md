# Design System

Status: **Implemented (Phase 3, 2026-12-25)** with Tailwind CSS v4 tokens + shadcn/ui
(Radix base, "Nova" preset, re-themed to the Buildora palette).

Where things live:
- Tokens: `frontend/src/app/globals.css` (Buildora colours mapped onto shadcn variable names).
- Generated primitives: `frontend/src/components/ui/*` (shadcn source, owned by us; regenerate with
  `yarn dlx shadcn@4.24.1 add <name>` in `frontend/`).
- Buildora components: `frontend/src/components/shared/*` (DataTable, forms, states, badges…) and
  `frontend/src/components/layout/*` (shell, sidebar, header, switchers, search).
- Living reference (development only): http://localhost:3000/design-system and
  http://localhost:3000/preview/workspace (shell + inventory screen on sample data, with a
  "preview as" role switcher).

Implementation decisions:
- **Contrast:** brand `#718096` secondary text is 4.0:1 on white, below WCAG AA for small text.
  `--muted-foreground` is `#5F6B7A` instead. Status colours are used for fills and icons; text uses
  darker `*-text` variants (`text-success-text`, `text-warning-text`…) that meet AA.
- **Theme (light / dark / device setting):** `next-themes` (class strategy, storage key
  `buildora-theme`, CSP nonce passed from `proxy.ts` via `layout.tsx`). The switch is in the user
  menu. Dark values are selected steps of the brand greens under `.dark` (not an inversion); every
  token, including the status and chart colours, has a dark value. Toasts follow the theme. Text on
  a destructive fill uses `text-destructive-foreground` (white in light mode, near-black in dark mode).
- **Cursors:** buttons, tabs, menu items, options, checkboxes, switches, selects and `summary` show
  the pointer; disabled controls (`:disabled`, `aria-disabled="true"`) show "not allowed". The rules
  live in the base layer of `globals.css`; never add `cursor-default` to an interactive element.
- **Tabs:** use `components/ui/tabs.tsx` (Radix: arrow keys, Home/End, ARIA). Give each
  `TabsContent` a `min-h-*` so short or loading panels don't make the page jump. Route-based section
  navigation (finance, settings) stays as links.
- **Layout stability:** `html` reserves the scrollbar gutter (`scrollbar-gutter: stable`), and the
  margin Radix adds while a menu or dialog locks scrolling is removed, so opening a menu, switching
  tabs or loading a short page never shifts the layout sideways.
- **Data tables:** TanStack Table v9, two modes.
  - **Client mode (default):** the table sorts the rows it was given (text locale-aware, numbers and
    money numerically, dates by time, empty values last), with page-number pagination (10/25/50/100
    rows, "Showing x–y of z", first/previous/next/last). Screens load the full filtered list (e.g.
    `useAllMembers`, units up to 5,000) and let the table sort and page it.
  - **Server mode:** pass `sorting` + `onSortingChange` (the server sorts) and paginate with
    `DataTablePagination` (cursor Previous/Next) or `DataTableLoadMore`, e.g. the audit log.
  - Pass stable `data` (a module-level empty array, not `?? []`). Density toggle is persisted per browser.
- **Scrollbars:** `scrollbar-thin` (themed thin scrollbar) and `scrollbar-none` (scrollable strips
  such as tab bars) utilities in `globals.css`; apply them to every scroll container.
- **Dialogs:** never taller than the viewport (1rem margin); header and footer stay visible while the
  body scrolls; footer buttons stack on phones. `DialogContent` accepts `bodyClassName`. Selects open
  as dropdowns below their field. Side sheets are full-width on phones.
- **Layout:** page padding 16/24/32px (phone/tablet/desktop), content max 1440px; the sidebar is an
  off-canvas sheet below 768px and closes after navigation; nothing may scroll the page sideways at 360px.
- **Forms:** React Hook Form `<Controller>` + `useYupForm(schema)` with the **same Yup schemas the
  API uses** (`@buildora/shared`); `applyServerFieldErrors` puts 422/409 field errors on the right field.
- **Permissions in the UI** (`<Can>`, `useCan`, sidebar filtering) are cosmetic; the API enforces.
- **Framer Motion** is not installed yet: dialogs and drawers animate through `tw-animate-css`.
  Add it only when a specific interaction needs it.
- Accessibility is checked automatically with axe-core in component tests (contrast excluded; jsdom
  cannot measure it).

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

Each status colour has a soft background variant (≈10% tint) for badges. Dark mode uses its own
steps of the same hues (see `.dark` in `globals.css`); components only use the tokens. Small legend
swatches use the solid status colour, because the soft tints are too faint at that size.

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
| MultiSelect (`components/shared/multi-select.tsx`) | Searchable multi-select for form fields (the role pickers). Wraps `react-multiselect-ui` (patched); searches by label, shows chips, recolours the package's zinc palette to our tokens via `.multi-select-theme`. Inside a dialog its panel is rendered in the dialog, Escape closes only the panel. Use it only through this wrapper; toolbar filters stay `FilterDropdown` |
| ImpersonationBanner | Red read-only banner with "Stop viewing", shown on every workspace page while an Owner views as a member |

`DialogContent` is centred with `inset-0 m-auto`, not a CSS transform: a transform would make it
the containing block of popovers rendered inside it and clip them.

### Data fetching

Every API call goes through TanStack Query, in one structure per feature
(`features/<feature>/api.ts`):

1. **Keys**: a key factory (`crmKeys`, `financeKeys`, …) built on the area roots in
   `lib/query.ts` (`tenantKeys.crm(orgId)` → `['org', orgId, 'crm']`). Never write a key array
   by hand outside a factory; to refresh another feature's data use its `tenantKeys` root.
2. **Reads**: `useX(orgId, …)` hooks on `useQuery` / `useInfiniteQuery` (cursor lists),
   calling `apiData` / `apiRequest` from `lib/api-client.ts`. A query needed outside React
   (e.g. after sign-in) is shared as `queryOptions` (`myOrganizationsQuery()`).
3. **Writes**: `useX(orgId)` hooks on `useApiMutation` from `lib/query.ts`, which names what
   the change makes out of date: `invalidates` (refetched before the mutation resolves),
   `alsoInvalidates` (refreshed in the background), `onSuccess` (e.g. `setQueryData` first).
   A feature whose writes all refresh the same data wraps it once (`useFinanceMutation`).
4. **Components** call only these hooks: `isPending` for busy buttons, `mutateAsync` in forms,
   errors through `toast` or the form. Never `apiRequest` or a hand-made `loading` flag.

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
