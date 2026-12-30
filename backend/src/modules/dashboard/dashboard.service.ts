import {
  DASHBOARD_MONTHS,
  OPEN_LEAD_STATUSES,
  SOLD_BOOKING_STATUSES,
  type DashboardCollectionsDto,
  type DashboardCrmDto,
  type DashboardReceivablesDto,
  type DashboardSalesDto,
  type DashboardSummaryDto,
  type DashboardUnitsDto,
  type PermissionKey,
} from '@buildora/shared';
import { Prisma, type PrismaClient } from '../../database/prisma.js';
import { withTenant, type TenantTx } from '../../database/tenant.js';
import type { TenantContext } from '../../types/context.js';
import { projectsWith } from '../authz/project-access.js';
import { expireDueHolds } from '../bookings/booking-common.js';
import { leadVisibilityWhere } from '../crm/lead-access.js';
import { OPEN_INVOICE_STATUSES } from '../finance/receivables-common.js';

/**
 * The workspace dashboard (Phase 6.6). One read transaction computes every section the
 * member may see; each section uses the projects where the member holds that area's view
 * permission (read from the verified tenant context, never the request):
 * projects → `project.view`, units → `property.view`, sales → `booking.view`,
 * collections → `finance.payment.view`, receivables → `finance.invoice.view`,
 * leads → `crm.lead.view_all` / `crm.lead.view_own` (same rules as the lead list).
 *
 * "This month" and the monthly series use the organization's time zone.
 */

type Scope = 'all' | string[];

const visible = (scope: Scope) => scope === 'all' || scope.length > 0;

/** Prisma filter on `projectId` for a scope. */
const projectWhere = (scope: Scope) => (scope === 'all' ? {} : { projectId: { in: scope } });

/** Raw-SQL filter on `project_id` for a scope (empty fragment for organization-wide). */
const projectSql = (scope: Scope) =>
  scope === 'all' ? Prisma.empty : Prisma.sql`AND project_id = ANY(${scope}::uuid[])`;

/** "YYYY-MM-DD" of `now` in the time zone. */
export function localDay(now: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** The `count` months ending with `month` ("YYYY-MM"), oldest first. */
export function monthsEndingWith(month: string, count: number): string[] {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const out: string[] = [];
  for (let i = count - 1; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return out;
}

const fill = <T extends { month: string }>(months: string[], rows: T[], empty: (m: string) => T) =>
  months.map((m) => rows.find((r) => r.month === m) ?? empty(m));

const money = (v: Prisma.Decimal | null | undefined) => (v ?? new Prisma.Decimal(0)).toFixed(2);

interface Window {
  orgId: string;
  timeZone: string;
  today: string;
  month: string;
  months: string[];
  /** First day of the oldest chart month (a calendar date). */
  firstDay: string;
  /** The current month's first moment as an instant (organization time zone). */
  monthStart: Date;
  now: Date;
}

async function units(tx: TenantTx, w: Window, scope: Scope): Promise<DashboardUnitsDto> {
  const projects = await tx.project.findMany({
    where: {
      organizationId: w.orgId,
      archivedAt: null,
      ...(scope === 'all' ? {} : { id: { in: scope } }),
    },
    select: { id: true, code: true, name: true },
    orderBy: { code: 'asc' },
  });
  const grouped = await tx.propertyUnit.groupBy({
    by: ['projectId', 'status'],
    where: { organizationId: w.orgId, projectId: { in: projects.map((p) => p.id) } },
    _count: { _all: true },
  });
  const count = (projectId: string | null, ...statuses: string[]) =>
    grouped
      .filter(
        (g) => (projectId === null || g.projectId === projectId) && statuses.includes(g.status),
      )
      .reduce((sum, g) => sum + g._count._all, 0);
  const byProject = projects.map((p) => ({
    projectId: p.id,
    code: p.code,
    name: p.name,
    available: count(p.id, 'AVAILABLE'),
    onHold: count(p.id, 'ON_HOLD'),
    booked: count(p.id, 'BOOKED'),
    sold: count(p.id, 'SOLD'),
    unavailable: count(p.id, 'BLOCKED', 'NOT_FOR_SALE'),
  }));
  return {
    total: grouped.reduce((sum, g) => sum + g._count._all, 0),
    available: count(null, 'AVAILABLE'),
    onHold: count(null, 'ON_HOLD'),
    booked: count(null, 'BOOKED'),
    sold: count(null, 'SOLD'),
    unavailable: count(null, 'BLOCKED', 'NOT_FOR_SALE'),
    byProject,
  };
}

async function sales(tx: TenantTx, w: Window, scope: Scope): Promise<DashboardSalesDto> {
  // Lazy hold expiry before any read of bookings (a stale hold must not show as live).
  await expireDueHolds(tx, w.orgId, { projectIds: scope });
  const sold = [...SOLD_BOOKING_STATUSES] as string[];
  const rows = await tx.$queryRaw<{ month: string; bookings: number; value: string }[]>`
    SELECT to_char(confirmed_at AT TIME ZONE ${w.timeZone}, 'YYYY-MM') AS month,
           count(*)::int AS bookings,
           COALESCE(sum(agreement_value), 0)::text AS value
    FROM bookings
    WHERE organization_id = ${w.orgId}::uuid
      AND confirmed_at >= ((${w.firstDay}::date)::timestamp AT TIME ZONE ${w.timeZone})
      AND status::text = ANY(${sold})
      ${projectSql(scope)}
    GROUP BY 1`;
  const monthly = fill(
    w.months,
    rows.map((r) => ({
      month: r.month,
      bookings: r.bookings,
      value: new Prisma.Decimal(r.value).toFixed(2),
    })),
    (month) => ({ month, bookings: 0, value: '0.00' }),
  );
  const current = monthly[monthly.length - 1] ?? { bookings: 0, value: '0.00' };
  const holds = await tx.booking.findMany({
    where: {
      organizationId: w.orgId,
      status: 'ON_HOLD',
      holdExpiresAt: { gte: w.now, lte: new Date(w.now.getTime() + 24 * 60 * 60 * 1000) },
      ...projectWhere(scope),
    },
    select: {
      id: true,
      bookingNumber: true,
      holdExpiresAt: true,
      customer: { select: { fullName: true } },
      unit: { select: { unitNumber: true, building: { select: { name: true } } } },
    },
    orderBy: [{ holdExpiresAt: 'asc' }, { id: 'asc' }],
    take: 5,
  });
  return {
    bookingsThisMonth: current.bookings,
    bookingValueThisMonth: current.value,
    monthly,
    holdsExpiringSoon: holds.map((h) => ({
      bookingId: h.id,
      bookingNumber: h.bookingNumber,
      unitLabel: `${h.unit.building.name} ${h.unit.unitNumber}`,
      customerName: h.customer.fullName,
      holdExpiresAt: (h.holdExpiresAt ?? w.now).toISOString(),
    })),
  };
}

async function collections(
  tx: TenantTx,
  w: Window,
  scope: Scope,
): Promise<DashboardCollectionsDto> {
  // Net of bounces and reversals: only payments that are still CLEARED count.
  const rows = await tx.$queryRaw<{ month: string; amount: string }[]>`
    SELECT to_char(cleared_date, 'YYYY-MM') AS month, COALESCE(sum(amount), 0)::text AS amount
    FROM payments
    WHERE organization_id = ${w.orgId}::uuid
      AND status = 'CLEARED'
      AND cleared_date >= ${w.firstDay}::date
      ${projectSql(scope)}
    GROUP BY 1`;
  const monthly = fill(
    w.months,
    rows.map((r) => ({ month: r.month, amount: new Prisma.Decimal(r.amount).toFixed(2) })),
    (month) => ({ month, amount: '0.00' }),
  );
  return { thisMonth: monthly[monthly.length - 1]?.amount ?? '0.00', monthly };
}

async function receivables(
  tx: TenantTx,
  w: Window,
  scope: Scope,
): Promise<DashboardReceivablesDto> {
  const open = {
    organizationId: w.orgId,
    status: { in: [...OPEN_INVOICE_STATUSES] },
    ...projectWhere(scope),
  } satisfies Prisma.InvoiceWhereInput;
  const overdueWhere = { ...open, dueDate: { lt: new Date(`${w.today}T00:00:00.000Z`) } };
  const all = await tx.invoice.aggregate({ where: open, _sum: { total: true, paidAmount: true } });
  const late = await tx.invoice.aggregate({
    where: overdueWhere,
    _sum: { total: true, paidAmount: true },
  });
  const lateCount = await tx.invoice.count({ where: overdueWhere });
  const oldest = await tx.invoice.findMany({
    where: overdueWhere,
    select: {
      id: true,
      invoiceNumber: true,
      dueDate: true,
      total: true,
      paidAmount: true,
      customer: { select: { fullName: true } },
      booking: { select: { bookingNumber: true } },
    },
    orderBy: [{ dueDate: 'asc' }, { id: 'asc' }],
    take: 5,
  });
  const balance = (s: { total: Prisma.Decimal | null; paidAmount: Prisma.Decimal | null }) =>
    money((s.total ?? new Prisma.Decimal(0)).sub(s.paidAmount ?? 0));
  return {
    outstanding: balance(all._sum),
    overdue: balance(late._sum),
    overdueCount: lateCount,
    overdueDemands: oldest.map((i) => ({
      invoiceId: i.id,
      invoiceNumber: i.invoiceNumber ?? '',
      customerName: i.customer.fullName,
      bookingNumber: i.booking.bookingNumber,
      dueDate: i.dueDate.toISOString().slice(0, 10),
      outstanding: money(i.total.sub(i.paidAmount)),
    })),
  };
}

async function crm(tx: TenantTx, ctx: TenantContext, w: Window): Promise<DashboardCrmDto> {
  const leads = { organizationId: w.orgId, deletedAt: null, ...leadVisibilityWhere(ctx) };
  const open = { status: { in: [...OPEN_LEAD_STATUSES] } };
  const openLeads = await tx.lead.count({ where: { AND: [leads, open] } });
  const newThisMonth = await tx.lead.count({
    where: { AND: [leads, { createdAt: { gte: w.monthStart } }] },
  });
  const followUps = await tx.followUp.findMany({
    where: {
      organizationId: w.orgId,
      assignedMemberId: ctx.memberId,
      status: 'PENDING',
      dueAt: { lte: new Date(w.now.getTime() + 7 * 24 * 60 * 60 * 1000) },
      lead: { AND: [leads, open] },
    },
    select: {
      id: true,
      dueAt: true,
      note: true,
      lead: { select: { id: true, fullName: true } },
    },
    orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
    take: 5,
  });
  return {
    openLeads,
    newThisMonth,
    myFollowUps: followUps.map((f) => ({
      followUpId: f.id,
      leadId: f.lead.id,
      leadName: f.lead.fullName,
      dueAt: f.dueAt.toISOString(),
      note: f.note,
      overdue: f.dueAt.getTime() < w.now.getTime(),
    })),
  };
}

export function createDashboardService(prisma: PrismaClient) {
  return {
    /** GET /organization/dashboard */
    summary(ctx: TenantContext, now = new Date()): Promise<DashboardSummaryDto> {
      const scope = (key: PermissionKey): Scope => projectsWith(ctx, key);
      return withTenant(prisma, ctx, async (tx) => {
        const settings = await tx.organizationSettings.findFirst({
          where: { organizationId: ctx.organizationId },
          select: { timeZone: true },
        });
        const timeZone = settings?.timeZone ?? 'Asia/Kolkata';
        const today = localDay(now, timeZone);
        const month = today.slice(0, 7);
        const months = monthsEndingWith(month, DASHBOARD_MONTHS);
        const firstDay = `${months[0] ?? month}-01`;
        // Local midnight of the 1st, as an instant (Postgres knows the zone rules).
        const startRows = await tx.$queryRaw<{ start: Date }[]>`
          SELECT ((${`${month}-01`}::date)::timestamp AT TIME ZONE ${timeZone}) AS start`;
        const start = startRows[0]?.start ?? now;
        const w: Window = {
          orgId: ctx.organizationId,
          timeZone,
          today,
          month,
          months,
          firstDay,
          monthStart: start,
          now,
        };

        const projectScope = scope('project.view');
        const unitScope = scope('property.view');
        const bookingScope = scope('booking.view');
        const paymentScope = scope('finance.payment.view');
        const invoiceScope = scope('finance.invoice.view');
        const seesLeads =
          visible(scope('crm.lead.view_all')) || visible(scope('crm.lead.view_own'));

        // Sequential on purpose: one transaction, one connection.
        const projects = visible(projectScope)
          ? {
              active: await tx.project.count({
                where: {
                  organizationId: ctx.organizationId,
                  archivedAt: null,
                  ...(projectScope === 'all' ? {} : { id: { in: projectScope } }),
                },
              }),
            }
          : null;
        return {
          generatedAt: now.toISOString(),
          timeZone,
          month,
          projects,
          units: visible(unitScope) ? await units(tx, w, unitScope) : null,
          sales: visible(bookingScope) ? await sales(tx, w, bookingScope) : null,
          collections: visible(paymentScope) ? await collections(tx, w, paymentScope) : null,
          receivables: visible(invoiceScope) ? await receivables(tx, w, invoiceScope) : null,
          crm: seesLeads ? await crm(tx, ctx, w) : null,
        };
      });
    },
  };
}

export type DashboardService = ReturnType<typeof createDashboardService>;
