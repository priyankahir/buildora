/**
 * Phase 6.6 — the workspace dashboard. `GET /organization/dashboard` returns one summary;
 * every section is computed only from the projects the member may see for that area and is
 * `null` when the member holds none of its permissions (the UI hides it).
 *
 * Money is a decimal string; months are `YYYY-MM` in the organization's time zone.
 */

export interface DashboardProjectsDto {
  /** Projects not archived (`project.view`). */
  active: number;
}

export interface DashboardUnitsByProjectDto {
  projectId: string;
  code: string;
  name: string;
  available: number;
  onHold: number;
  booked: number;
  sold: number;
  /** Blocked or not for sale. */
  unavailable: number;
}

export interface DashboardUnitsDto {
  total: number;
  available: number;
  onHold: number;
  booked: number;
  sold: number;
  unavailable: number;
  byProject: DashboardUnitsByProjectDto[];
}

export interface DashboardHoldDto {
  bookingId: string;
  bookingNumber: string;
  unitLabel: string;
  customerName: string;
  holdExpiresAt: string;
}

export interface DashboardMonthlySalesDto {
  month: string;
  /** Bookings confirmed in the month that are still sold. */
  bookings: number;
  value: string;
}

export interface DashboardSalesDto {
  bookingsThisMonth: number;
  bookingValueThisMonth: string;
  /** Last 6 months, oldest first (current month included). */
  monthly: DashboardMonthlySalesDto[];
  /** Holds that run out within 24 hours, soonest first (at most 5). */
  holdsExpiringSoon: DashboardHoldDto[];
}

export interface DashboardMonthlyCollectionDto {
  month: string;
  amount: string;
}

export interface DashboardCollectionsDto {
  /** Cleared payments with a cleared date in the current month. */
  thisMonth: string;
  monthly: DashboardMonthlyCollectionDto[];
}

export interface DashboardOverdueDemandDto {
  invoiceId: string;
  invoiceNumber: string;
  customerName: string;
  bookingNumber: string;
  dueDate: string;
  outstanding: string;
}

export interface DashboardReceivablesDto {
  /** Issued and partly paid demands: total − paid. */
  outstanding: string;
  /** The part of `outstanding` past its due date. */
  overdue: string;
  overdueCount: number;
  /** Oldest overdue demands first (at most 5). */
  overdueDemands: DashboardOverdueDemandDto[];
}

export interface DashboardFollowUpDto {
  followUpId: string;
  leadId: string;
  leadName: string;
  dueAt: string;
  note: string | null;
  overdue: boolean;
}

export interface DashboardCrmDto {
  /** Visible leads in an open status. */
  openLeads: number;
  /** Visible leads created this month. */
  newThisMonth: number;
  /** The member's own pending follow-ups due within 7 days (overdue first, at most 5). */
  myFollowUps: DashboardFollowUpDto[];
}

export interface DashboardSummaryDto {
  generatedAt: string;
  timeZone: string;
  /** The current month (`YYYY-MM`) the "this month" figures refer to. */
  month: string;
  projects: DashboardProjectsDto | null;
  units: DashboardUnitsDto | null;
  sales: DashboardSalesDto | null;
  collections: DashboardCollectionsDto | null;
  receivables: DashboardReceivablesDto | null;
  crm: DashboardCrmDto | null;
}

/** Number of months in the dashboard charts. */
export const DASHBOARD_MONTHS = 6;
