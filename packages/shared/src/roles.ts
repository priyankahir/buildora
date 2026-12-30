import {
  ALL_PERMISSION_KEYS,
  PERMISSIONS,
  type PermissionKey,
  type PermissionModule,
} from './permissions.js';

/**
 * Default role templates (docs/ROLE_PERMISSION_MATRIX.md §3). Every new organization
 * receives a copy of these as `is_system` roles. Organizations may edit them (except
 * the Owner role) or create custom roles.
 *
 * "Super Admin" is Buildora platform staff, not an organization role (decision D-8).
 */
export const SYSTEM_ROLE_KEYS = [
  'ORG_OWNER',
  'ADMIN',
  'PROJECT_MANAGER',
  'SALES_MANAGER',
  'SALES_EXECUTIVE',
  'FINANCE_MANAGER',
  'ACCOUNTANT',
  'CONSTRUCTION_MANAGER',
  'PROCUREMENT_MANAGER',
  'INVENTORY_MANAGER',
  'HR_MANAGER',
  'EMPLOYEE',
  'READ_ONLY',
] as const;

export type SystemRoleKey = (typeof SYSTEM_ROLE_KEYS)[number];

export interface SystemRoleTemplate {
  key: SystemRoleKey;
  name: string;
  description: string;
  permissions: readonly PermissionKey[];
}

const moduleKeys = (...modules: PermissionModule[]): PermissionKey[] =>
  ALL_PERMISSION_KEYS.filter((key) => modules.includes(PERMISSIONS[key].module));

const unique = (...lists: (readonly PermissionKey[])[]): PermissionKey[] => [
  ...new Set(lists.flat()),
];

/** Basics most staff roles share: own tasks, documents, approvals assigned to them. */
const STAFF_BASICS: PermissionKey[] = [
  'task.view_own',
  'task.manage',
  'document.view',
  'document.upload',
  'approval.act',
];

const READ_ONLY_EXCLUDED_MODULES: PermissionModule[] = ['organization', 'hr'];

export const SYSTEM_ROLE_TEMPLATES: readonly SystemRoleTemplate[] = [
  {
    key: 'ORG_OWNER',
    name: 'Organization Owner',
    description: 'Full control, including billing and ownership. Cannot be edited or deleted.',
    permissions: ALL_PERMISSION_KEYS,
  },
  {
    key: 'ADMIN',
    name: 'Admin',
    description: 'Manages everything except billing and ownership.',
    // Billing and 'View as member' stay with the Owner.
    permissions: ALL_PERMISSION_KEYS.filter(
      (k) => k !== 'org.billing.manage' && k !== 'org.member.impersonate',
    ),
  },
  {
    key: 'PROJECT_MANAGER',
    name: 'Project Manager',
    description: 'Runs assigned projects end to end.',
    permissions: unique(STAFF_BASICS, moduleKeys('projects', 'construction'), [
      'org.member.view',
      'property.view',
      'property.create',
      'property.edit',
      'property.pricing.view',
      'crm.lead.view_all',
      'customer.view',
      'booking.view',
      'finance.invoice.view',
      'finance.payment.view',
      'finance.expense.view',
      'finance.expense.create',
      'procurement.request.view',
      'procurement.request.create',
      'procurement.request.approve',
      'procurement.po.view',
      'procurement.po.approve',
      'inventory.view',
      'vendor.view',
      'contractor.view',
      'legal.view',
      'report.view',
      'report.export',
      'task.view_all',
    ]),
  },
  {
    key: 'SALES_MANAGER',
    name: 'Sales Manager',
    description: 'Leads the sales team: all leads, bookings and approvals.',
    permissions: unique(STAFF_BASICS, moduleKeys('crm', 'bookings'), [
      'org.member.view',
      'project.view',
      'property.view',
      'property.create',
      'property.edit',
      'property.block',
      'property.pricing.view',
      'customer.view',
      'customer.create',
      'customer.edit',
      'customer.kyc.view',
      'finance.invoice.view',
      'finance.payment.view',
      'report.view',
      'report.export',
      'task.view_all',
    ]).filter((k) => k !== 'booking.cancel_registered'),
  },
  {
    key: 'SALES_EXECUTIVE',
    name: 'Sales Executive',
    description: 'Works own leads, holds units and requests booking confirmation.',
    permissions: unique(STAFF_BASICS, [
      'project.view',
      'property.view',
      'crm.lead.view_own',
      'crm.lead.create',
      'crm.lead.edit',
      'crm.site_visit.manage',
      'customer.view',
      'customer.create',
      'customer.edit',
      'booking.view',
      'booking.hold',
      'booking.confirm',
      'finance.invoice.view',
      'finance.payment.view',
      'report.view',
    ]).filter((k) => k !== 'approval.act'),
  },
  {
    key: 'FINANCE_MANAGER',
    name: 'Finance Manager',
    description: 'Owns finance: posting, reversals, period close and refunds approval.',
    permissions: unique(STAFF_BASICS, moduleKeys('finance'), [
      'org.member.view',
      'org.audit.view',
      'project.view',
      'property.view',
      'property.pricing.view',
      'customer.view',
      'customer.kyc.view',
      'booking.view',
      'booking.approve',
      'procurement.request.view',
      'procurement.po.view',
      'inventory.view',
      'vendor.view',
      'contractor.view',
      'vendor.bank.approve',
      'legal.view',
      'report.view',
      'report.export',
    ]),
  },
  {
    key: 'ACCOUNTANT',
    name: 'Accountant',
    description: 'Records payments, issues invoices and receipts, drafts journals.',
    permissions: unique(STAFF_BASICS, [
      'project.view',
      'property.view',
      'customer.view',
      'booking.view',
      'finance.invoice.view',
      'finance.invoice.create',
      'finance.invoice.issue',
      'finance.payment.view',
      'finance.payment.record',
      'finance.receipt.issue',
      'finance.expense.view',
      'finance.expense.create',
      'finance.expense.reimburse',
      'finance.bill.view',
      'finance.bill.create',
      'finance.vendor_payment.view',
      'finance.vendor_payment.create',
      'finance.vendor_payment.pay',
      'finance.journal.view',
      'finance.journal.create',
      'finance.report.view',
      'procurement.request.view',
      'procurement.po.view',
      'inventory.view',
      'vendor.view',
      'contractor.view',
      'report.view',
    ]).filter((k) => k !== 'approval.act'),
  },
  {
    key: 'CONSTRUCTION_MANAGER',
    name: 'Construction Manager',
    description: 'Plans and supervises site work, contractors and quality.',
    permissions: unique(STAFF_BASICS, moduleKeys('construction'), [
      'org.member.view',
      'project.view',
      'property.view',
      'finance.expense.view',
      'finance.expense.create',
      'procurement.request.view',
      'procurement.request.create',
      'inventory.view',
      'inventory.stock.issue',
      'vendor.view',
      'contractor.view',
      'legal.view',
      'report.view',
      'task.view_all',
    ]),
  },
  {
    key: 'PROCUREMENT_MANAGER',
    name: 'Procurement Manager',
    description: 'Runs purchasing: requests, quotations, purchase orders, vendors.',
    // Bank account approvals stay with finance (segregation of duties): the people who
    // manage vendors must not also approve where their money goes.
    permissions: unique(STAFF_BASICS, moduleKeys('procurement', 'vendors'), [
      'org.member.view',
      'project.view',
      'finance.expense.view',
      'finance.expense.create',
      'finance.bill.view',
      'inventory.view',
      'report.view',
    ]).filter((k) => k !== 'vendor.bank.approve'),
  },
  {
    key: 'INVENTORY_MANAGER',
    name: 'Inventory Manager',
    description: 'Manages warehouses, stock movements, adjustments and goods receipts.',
    permissions: unique(STAFF_BASICS, moduleKeys('inventory'), [
      'org.member.view',
      'project.view',
      'procurement.request.view',
      'procurement.request.create',
      'procurement.po.view',
      'procurement.grn.create',
      'vendor.view',
      'report.view',
    ]),
  },
  {
    key: 'HR_MANAGER',
    name: 'HR Manager',
    description: 'Manages employees, leave and attendance.',
    permissions: unique(STAFF_BASICS, moduleKeys('hr'), ['org.member.view', 'report.view']),
  },
  {
    key: 'EMPLOYEE',
    name: 'Employee',
    description: 'Basic access: own tasks, expenses, leave and site reports.',
    permissions: [
      'project.view',
      'construction.view',
      'construction.dsr.create',
      'finance.expense.create',
      'procurement.request.create',
      'hr.leave.apply',
      'document.view',
      'task.view_own',
      'task.manage',
    ],
  },
  {
    key: 'READ_ONLY',
    name: 'Read Only',
    description: 'Can view business data. No changes, exports, identity documents or audit log.',
    permissions: ALL_PERMISSION_KEYS.filter(
      (k) =>
        (k.endsWith('.view') || k.endsWith('.view_all')) &&
        !READ_ONLY_EXCLUDED_MODULES.includes(PERMISSIONS[k].module) &&
        !('sensitive' in PERMISSIONS[k]),
    ),
  },
];

export function getSystemRoleTemplate(key: SystemRoleKey): SystemRoleTemplate {
  const template = SYSTEM_ROLE_TEMPLATES.find((t) => t.key === key);
  if (!template) throw new Error(`Unknown system role ${key}`);
  return template;
}
