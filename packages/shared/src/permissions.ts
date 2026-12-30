/**
 * Permission catalogue — the single source of truth (docs/ROLE_PERMISSION_MATRIX.md §2).
 *
 * Keys follow `module.resource.action`. Organizations combine these into roles; they
 * cannot invent new ones. The backend seeds this list into the `permissions` table and
 * enforces it on every route; the frontend uses it only to hide UI (cosmetic).
 */
export interface PermissionDefinition {
  module: PermissionModule;
  description: string;
  /** Sensitive permissions may require MFA and are highlighted in the role editor. */
  sensitive?: boolean;
}

export type PermissionModule =
  | 'organization'
  | 'projects'
  | 'properties'
  | 'crm'
  | 'customers'
  | 'bookings'
  | 'finance'
  | 'procurement'
  | 'inventory'
  | 'construction'
  | 'vendors'
  | 'hr'
  | 'legal'
  | 'documents'
  | 'reports'
  | 'tasks';

const p = (
  module: PermissionModule,
  description: string,
  sensitive = false,
): PermissionDefinition =>
  sensitive ? { module, description, sensitive } : { module, description };

export const PERMISSIONS = {
  // Organization
  'org.settings.view': p('organization', 'View organization profile and settings'),
  'org.settings.manage': p('organization', 'Edit organization profile and settings', true),
  'org.billing.manage': p('organization', 'Manage subscription and billing', true),
  'org.member.view': p('organization', 'View organization members'),
  'org.member.invite': p('organization', 'Invite people to the organization', true),
  'org.member.manage': p('organization', 'Change, suspend or remove members', true),
  'org.member.impersonate': p(
    'organization',
    'View the app as another member (read-only, 30 minutes, audited)',
    true,
  ),
  'org.role.view': p('organization', 'View roles and their permissions'),
  'org.role.manage': p('organization', 'Create and edit roles', true),
  'org.audit.view': p('organization', 'View the audit log', true),
  'org.branch.manage': p('organization', 'Manage branches and departments'),

  // Projects
  'project.view': p('projects', 'View projects'),
  'project.create': p('projects', 'Create projects'),
  'project.edit': p('projects', 'Edit projects'),
  'project.archive': p('projects', 'Archive projects'),
  'project.team.manage': p('projects', 'Manage project teams'),
  'project.document.manage': p('projects', 'Manage project documents'),

  // Properties
  'property.view': p('properties', 'View property inventory'),
  'property.create': p('properties', 'Create buildings, floors and units'),
  'property.edit': p('properties', 'Edit property details'),
  'property.delete': p('properties', 'Delete never-booked units'),
  'property.pricing.view': p('properties', 'View internal pricing (floor price, cost)'),
  'property.pricing.edit': p('properties', 'Edit prices', true),
  'property.block': p('properties', 'Block units (management hold)'),
  'property.export': p('properties', 'Export property data', true),

  // CRM
  'crm.lead.view_own': p('crm', 'View leads assigned to or created by me'),
  'crm.lead.view_all': p('crm', 'View all leads'),
  'crm.lead.create': p('crm', 'Create leads'),
  'crm.lead.edit': p('crm', 'Edit leads'),
  'crm.lead.assign': p('crm', 'Assign leads to team members'),
  'crm.lead.delete': p('crm', 'Delete leads'),
  'crm.lead.import': p('crm', 'Import leads'),
  'crm.lead.export': p('crm', 'Export leads', true),
  'crm.site_visit.manage': p('crm', 'Schedule and record site visits'),
  'crm.settings.manage': p('crm', 'Manage lead sources and CRM settings'),

  // Customers
  'customer.view': p('customers', 'View customers'),
  'customer.create': p('customers', 'Create customers'),
  'customer.edit': p('customers', 'Edit customers'),
  'customer.kyc.view': p('customers', 'View unmasked identity documents (PAN, Aadhaar)', true),
  'customer.export': p('customers', 'Export customer data', true),

  // Bookings
  'booking.view': p('bookings', 'View bookings'),
  'booking.hold': p('bookings', 'Place temporary holds on units'),
  'booking.confirm': p('bookings', 'Confirm bookings'),
  'booking.approve': p('bookings', 'Approve bookings pending approval'),
  'booking.cancel': p('bookings', 'Cancel bookings', true),
  'booking.cancel_registered': p('bookings', 'Cancel registered bookings', true),
  'booking.transfer': p('bookings', 'Transfer bookings to a new owner', true),
  'booking.discount.approve': p('bookings', 'Approve discounts', true),
  'booking.export': p('bookings', 'Export bookings', true),
  'payment_plan.manage': p('bookings', 'Manage payment plan templates'),

  // Finance
  'finance.invoice.view': p('finance', 'View invoices and demands'),
  'finance.invoice.create': p('finance', 'Create draft invoices'),
  'finance.invoice.issue': p('finance', 'Issue invoices'),
  'finance.invoice.cancel': p('finance', 'Cancel invoices', true),
  'finance.payment.view': p('finance', 'View payments'),
  'finance.payment.record': p('finance', 'Record payments'),
  'finance.payment.reverse': p('finance', 'Reverse payments', true),
  'finance.receipt.issue': p('finance', 'Issue receipts'),
  'finance.expense.view': p('finance', 'View expenses'),
  'finance.expense.create': p('finance', 'Submit expenses'),
  'finance.expense.approve': p('finance', 'Approve expenses', true),
  'finance.expense.reimburse': p('finance', 'Reimburse approved expense claims', true),
  'finance.bill.view': p('finance', 'View vendor bills'),
  'finance.bill.create': p('finance', 'Enter vendor bills'),
  'finance.bill.approve': p(
    'finance',
    'Approve vendor bills (price differences, bills without an order)',
    true,
  ),
  'finance.bill.cancel': p('finance', 'Cancel posted vendor bills', true),
  'finance.vendor_payment.view': p('finance', 'View vendor payments'),
  'finance.vendor_payment.create': p('finance', 'Prepare vendor payments'),
  'finance.vendor_payment.approve': p('finance', 'Approve vendor payments', true),
  'finance.vendor_payment.pay': p('finance', 'Mark approved vendor payments as paid', true),
  'finance.vendor_payment.reverse': p('finance', 'Reverse paid vendor payments', true),
  'finance.journal.view': p('finance', 'View journal entries and ledgers'),
  'finance.journal.create': p('finance', 'Create draft journal entries'),
  'finance.journal.post': p('finance', 'Post journal entries', true),
  'finance.journal.reverse': p('finance', 'Reverse posted journal entries', true),
  'finance.account.manage': p('finance', 'Manage the chart of accounts', true),
  'finance.period.close': p('finance', 'Close fiscal periods', true),
  'finance.report.view': p('finance', 'View financial reports'),
  'finance.export': p('finance', 'Export financial data', true),

  // Procurement
  'procurement.request.view': p('procurement', 'View purchase requests'),
  'procurement.request.create': p('procurement', 'Create purchase requests'),
  'procurement.request.approve': p('procurement', 'Approve purchase requests'),
  'procurement.quotation.manage': p('procurement', 'Manage vendor quotations'),
  'procurement.po.view': p('procurement', 'View purchase orders'),
  'procurement.po.create': p('procurement', 'Create purchase orders'),
  'procurement.po.approve': p('procurement', 'Approve purchase orders', true),
  'procurement.po.cancel': p('procurement', 'Cancel purchase orders'),
  'procurement.grn.create': p('procurement', 'Record goods receipts'),

  // Inventory
  'inventory.view': p('inventory', 'View stock and materials'),
  'inventory.item.manage': p('inventory', 'Manage inventory items'),
  'inventory.stock.issue': p('inventory', 'Issue stock to sites'),
  'inventory.stock.transfer': p('inventory', 'Transfer stock between warehouses'),
  'inventory.stock.adjust': p('inventory', 'Request stock adjustments'),
  'inventory.adjust.approve': p('inventory', 'Approve stock adjustments', true),
  'inventory.warehouse.manage': p('inventory', 'Manage warehouses'),

  // Construction
  'construction.view': p('construction', 'View construction progress'),
  'construction.plan.manage': p('construction', 'Plan milestones and activities'),
  'construction.work_order.manage': p('construction', 'Manage work orders'),
  'construction.dsr.create': p('construction', 'Submit daily site reports'),
  'construction.dsr.approve': p('construction', 'Approve daily site reports'),
  'construction.inspection.manage': p('construction', 'Record quality inspections'),
  'construction.progress.update': p('construction', 'Update progress and complete milestones'),

  // Vendors & contractors
  'vendor.view': p('vendors', 'View vendors'),
  'vendor.manage': p('vendors', 'Manage vendors'),
  'contractor.view': p('vendors', 'View contractors'),
  'contractor.manage': p('vendors', 'Manage contractors'),
  'vendor.bank.approve': p(
    'vendors',
    'Approve vendor bank account changes and view full account numbers',
    true,
  ),

  // HR
  'hr.employee.view': p('hr', 'View employees'),
  'hr.employee.manage': p('hr', 'Manage employees', true),
  'hr.leave.apply': p('hr', 'Apply for leave'),
  'hr.leave.approve': p('hr', 'Approve leave'),
  'hr.attendance.manage': p('hr', 'Manage attendance'),

  // Legal
  'legal.view': p('legal', 'View legal and compliance records'),
  'legal.manage': p('legal', 'Manage legal and compliance records'),

  // Documents
  'document.view': p('documents', 'View documents'),
  'document.upload': p('documents', 'Upload documents'),
  'document.delete': p('documents', 'Delete documents', true),

  // Reports
  'report.view': p('reports', 'View reports'),
  'report.export': p('reports', 'Export reports', true),

  // Tasks & approvals
  'task.view_own': p('tasks', 'View my tasks'),
  'task.view_all': p('tasks', 'View all tasks'),
  'task.manage': p('tasks', 'Create and update tasks'),
  'approval.act': p('tasks', 'Act on approval requests assigned to me'),
} as const satisfies Record<string, PermissionDefinition>;

export type PermissionKey = keyof typeof PERMISSIONS;

export const ALL_PERMISSION_KEYS = Object.keys(PERMISSIONS) as PermissionKey[];

export function isPermissionKey(value: string): value is PermissionKey {
  return Object.hasOwn(PERMISSIONS, value);
}
