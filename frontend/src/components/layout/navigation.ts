import type { LucideIcon } from 'lucide-react';
import {
  Banknote,
  Bell,
  Boxes,
  Building2,
  Contact,
  ClipboardCheck,
  ClipboardList,
  FileBarChart,
  FolderKanban,
  HardHat,
  Handshake,
  LayoutDashboard,
  Scale,
  Settings,
  ShieldCheck,
  ShoppingCart,
  Truck,
  UserRoundSearch,
  Users,
  Wallet,
  FilePlus2,
  FileText,
} from 'lucide-react';
import type { Route } from 'next';
import type { PermissionKey } from '@buildora/shared';

export interface NavItem {
  label: string;
  /** Path inside the workspace, e.g. "/projects" → /o/{slug}/projects */
  path: string;
  icon: LucideIcon;
  /** Shown when the member holds ANY of these (cosmetic; the API enforces). */
  anyOf?: PermissionKey[];
}

export interface NavSection {
  label: string;
  items: NavItem[];
}

/** Sidebar structure (docs/DESIGN_SYSTEM.md §5). */
export const NAV_SECTIONS: NavSection[] = [
  {
    label: 'Overview',
    items: [{ label: 'Dashboard', path: '/dashboard', icon: LayoutDashboard }],
  },
  {
    label: 'Sales',
    items: [
      { label: 'Projects', path: '/projects', icon: FolderKanban, anyOf: ['project.view'] },
      {
        label: 'Properties & Inventory',
        path: '/properties',
        icon: Building2,
        anyOf: ['property.view'],
      },
      {
        label: 'CRM & Leads',
        path: '/crm',
        icon: UserRoundSearch,
        anyOf: ['crm.lead.view_own', 'crm.lead.view_all'],
      },
      { label: 'Customers', path: '/customers', icon: Contact, anyOf: ['customer.view'] },
      { label: 'Bookings & Sales', path: '/bookings', icon: Handshake, anyOf: ['booking.view'] },
    ],
  },
  {
    label: 'Operations',
    items: [
      {
        label: 'Finance & Accounting',
        path: '/finance',
        icon: Wallet,
        anyOf: [
          'finance.invoice.view',
          'finance.payment.view',
          'finance.bill.view',
          'finance.vendor_payment.view',
          'finance.expense.create',
          'finance.expense.view',
          'finance.expense.approve',
          'finance.expense.reimburse',
          'finance.journal.view',
          'finance.report.view',
        ],
      },
      { label: 'Construction', path: '/construction', icon: HardHat, anyOf: ['construction.view'] },
      {
        label: 'Inventory & Materials',
        path: '/inventory',
        icon: Boxes,
        anyOf: ['inventory.view'],
      },
      {
        label: 'Procurement',
        path: '/procurement',
        icon: ShoppingCart,
        anyOf: [
          'procurement.request.view',
          'procurement.request.create',
          'procurement.quotation.manage',
          'procurement.po.view',
          'procurement.po.create',
        ],
      },
      {
        label: 'Vendors & Contractors',
        path: '/vendors',
        icon: Truck,
        anyOf: ['vendor.view', 'contractor.view'],
      },
    ],
  },
  {
    label: 'Organization',
    items: [
      {
        label: 'HR & Employees',
        path: '/hr',
        icon: Users,
        anyOf: ['hr.employee.view', 'hr.leave.apply'],
      },
      { label: 'Legal & Compliance', path: '/legal', icon: Scale, anyOf: ['legal.view'] },
      {
        label: 'Reports & Analytics',
        path: '/reports',
        icon: FileBarChart,
        anyOf: ['report.view'],
      },
      {
        label: 'Approvals',
        path: '/approvals',
        icon: ClipboardCheck,
        anyOf: ['approval.act', 'org.settings.manage'],
      },
      {
        label: 'Tasks',
        path: '/tasks',
        icon: ClipboardList,
        anyOf: ['task.view_own', 'task.view_all'],
      },
      { label: 'Notifications', path: '/notifications', icon: Bell },
      {
        label: 'Roles & Permissions',
        path: '/settings/roles',
        icon: ShieldCheck,
        anyOf: ['org.role.view'],
      },
      { label: 'Settings', path: '/settings', icon: Settings, anyOf: ['org.settings.view'] },
    ],
  },
];

export interface QuickCreateAction {
  label: string;
  path: string;
  icon: LucideIcon;
  permission: PermissionKey;
}

/** "Quick create" menu in the header; each entry needs its create permission. */
export const QUICK_CREATE_ACTIONS: QuickCreateAction[] = [
  { label: 'Project', path: '/projects/new', icon: FolderKanban, permission: 'project.create' },
  { label: 'Lead', path: '/crm/leads/new', icon: UserRoundSearch, permission: 'crm.lead.create' },
  { label: 'Customer', path: '/customers/new', icon: Users, permission: 'customer.create' },
  { label: 'Unit hold', path: '/bookings/new', icon: Handshake, permission: 'booking.hold' },
  { label: 'Vendor', path: '/vendors/new', icon: Truck, permission: 'vendor.manage' },
  {
    label: 'Payment',
    path: '/finance/payments/new',
    icon: Banknote,
    permission: 'finance.payment.record',
  },
  {
    label: 'Purchase request',
    path: '/procurement/requests/new',
    icon: ClipboardList,
    permission: 'procurement.request.create',
  },
  {
    label: 'Site report',
    path: '/construction/reports/new',
    icon: FileText,
    permission: 'construction.dsr.create',
  },
  {
    label: 'Expense',
    path: '/finance/expenses/new',
    icon: FilePlus2,
    permission: 'finance.expense.create',
  },
];

/** Keep only what the member may see. Sections left empty are dropped. */
export function visibleNavigation(permissions: ReadonlySet<PermissionKey>): NavSection[] {
  return NAV_SECTIONS.map((section) => ({
    ...section,
    items: section.items.filter(
      (item) => !item.anyOf || item.anyOf.some((p) => permissions.has(p)),
    ),
  })).filter((section) => section.items.length > 0);
}

export function visibleQuickCreate(permissions: ReadonlySet<PermissionKey>): QuickCreateAction[] {
  return QUICK_CREATE_ACTIONS.filter((a) => permissions.has(a.permission));
}

/**
 * Workspace URL builder. Typed routes cannot express pages that later phases will add,
 * so this is the single place that asserts the Route type.
 */
export function workspaceHref(slug: string, path: string): Route {
  return `/o/${encodeURIComponent(slug)}${path}` as Route;
}
