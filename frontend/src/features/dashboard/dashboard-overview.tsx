'use client';

import type { DashboardSummaryDto } from '@buildora/shared';
import {
  AlarmClock,
  Building2,
  CalendarClock,
  FolderKanban,
  Handshake,
  IndianRupee,
  LayoutDashboard,
  ReceiptText,
  UserPlus,
  Wallet,
} from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { workspaceHref } from '@/components/layout/navigation';
import { PageHeader } from '@/components/shared/page-header';
import { StatCard } from '@/components/shared/stat-card';
import { CardSkeleton, EmptyState, ErrorState } from '@/components/shared/states';
import { Button } from '@/components/ui/button';
import { Can, useWorkspace } from '@/features/workspace/workspace-context';
import { ApiError } from '@/lib/api-client';
import { formatDate, formatMoney, formatNumber } from '@/lib/format';
import { useDashboard } from './api';
import {
  monthLabel,
  MonthlyChart,
  UnitAvailabilityChart,
  type MonthPoint,
} from './dashboard-charts';

/**
 * Workspace dashboard (Phase 6.6): headline figures, six-month trend, unit
 * availability and the three "needs attention" lists. Every section comes from one
 * API call and is shown only when the API returned it (the member may see that area).
 */
export function DashboardOverview() {
  const { context, user } = useWorkspace();
  const slug = context.organization.slug;
  const firstName = user.fullName.split(' ')[0] ?? user.fullName;
  const summary = useDashboard(context.organization.id);

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Welcome, ${firstName}`}
        description={
          summary.data
            ? `${context.organization.name} · figures for ${monthLabel(summary.data.month, 'long')}`
            : context.organization.name
        }
        actions={
          <Can permission="org.member.invite">
            <Button asChild variant="outline">
              <Link href={workspaceHref(slug, '/settings/members')}>
                <UserPlus aria-hidden /> Invite your team
              </Link>
            </Button>
          </Can>
        }
      />
      {summary.isPending ? (
        <DashboardSkeleton />
      ) : summary.isError ? (
        <div className="rounded-lg border bg-card">
          <ErrorState
            message="We could not load the dashboard. Please try again."
            requestId={summary.error instanceof ApiError ? summary.error.requestId : undefined}
            onRetry={() => void summary.refetch()}
          />
        </div>
      ) : (
        <DashboardBody data={summary.data} slug={slug} />
      )}
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading dashboard">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <CardSkeleton key={i} className="h-28" />
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <CardSkeleton className="h-80" />
        <CardSkeleton className="h-80" />
      </div>
    </div>
  );
}

function Panel({
  title,
  description,
  action,
  children,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="min-w-0 rounded-lg border bg-card p-4 sm:p-5">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h2 className="font-medium">{title}</h2>
          {description ? (
            <p className="mt-0.5 text-[13px] text-muted-foreground">{description}</p>
          ) : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

function ViewAll({ href }: { href: ReturnType<typeof workspaceHref> }) {
  return (
    <Button asChild variant="ghost" size="sm" className="-mt-1 -mr-2 shrink-0">
      <Link href={href}>View all</Link>
    </Button>
  );
}

function ListEmpty({ children }: { children: ReactNode }) {
  return <p className="py-6 text-center text-[13px] text-muted-foreground">{children}</p>;
}

function DashboardBody({ data, slug }: { data: DashboardSummaryDto; slug: string }) {
  const { projects, units, sales, collections, receivables, crm, timeZone } = data;
  const href = (path: string) => workspaceHref(slug, path);

  if (!projects && !units && !sales && !collections && !receivables && !crm) {
    return (
      <div className="rounded-lg border bg-card">
        <EmptyState
          icon={LayoutDashboard}
          title="Nothing to show for your role yet"
          description="Your roles do not include projects, sales, finance or leads. Ask an administrator if you need access."
        />
      </div>
    );
  }

  if (projects?.active === 0 && (units?.total ?? 0) === 0) {
    return (
      <div className="rounded-lg border bg-card">
        <EmptyState
          icon={FolderKanban}
          title="Add your first project"
          description="Set up a project with its towers and units; bookings, collections and leads will appear here as you work. Want to look around first? Open the workspace menu and choose Try with sample data."
          action={
            <Can permission="project.create">
              <Button asChild>
                <Link href={href('/projects')}>Go to projects</Link>
              </Button>
            </Can>
          }
        />
      </div>
    );
  }

  const months: MonthPoint[] = (sales?.monthly ?? collections?.monthly ?? []).map((m, i) => ({
    month: m.month,
    bookings: sales?.monthly[i]?.bookings ?? null,
    bookingValue: sales?.monthly[i]?.value ?? null,
    collected: collections?.monthly[i]?.amount ?? null,
  }));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(13rem,1fr))] gap-4">
        {units ? (
          <StatCard
            label="Units available"
            value={formatNumber(units.available)}
            icon={Building2}
            hint={`of ${formatNumber(units.total)} · ${formatNumber(units.onHold)} on hold`}
          />
        ) : projects ? (
          <StatCard
            label="Active projects"
            value={formatNumber(projects.active)}
            icon={FolderKanban}
          />
        ) : null}
        {sales ? (
          <StatCard
            label="Bookings this month"
            value={formatNumber(sales.bookingsThisMonth)}
            icon={Handshake}
            hint={`${formatMoney(sales.bookingValueThisMonth, 'INR', { compact: true })} agreement value`}
          />
        ) : null}
        {collections ? (
          <StatCard
            label="Collected this month"
            value={formatMoney(collections.thisMonth, 'INR', { compact: true })}
            icon={Wallet}
            hint="Cleared payments"
          />
        ) : null}
        {receivables ? (
          <StatCard
            label="Outstanding dues"
            value={formatMoney(receivables.outstanding, 'INR', { compact: true })}
            icon={IndianRupee}
            hint={
              receivables.overdueCount > 0
                ? `${formatMoney(receivables.overdue, 'INR', { compact: true })} overdue · ${formatNumber(receivables.overdueCount)} demands`
                : 'Nothing overdue'
            }
          />
        ) : null}
        {crm ? (
          <StatCard
            label="Open leads"
            value={formatNumber(crm.openLeads)}
            icon={UserPlus}
            hint={`${formatNumber(crm.newThisMonth)} new this month`}
          />
        ) : null}
      </div>

      {months.length > 0 || (units && units.byProject.length > 0) ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {months.length > 0 ? (
            <Panel
              title={
                sales && collections ? 'Sales and collections' : sales ? 'Sales' : 'Collections'
              }
              description="Last six months. Sales count bookings that are still active."
            >
              <MonthlyChart points={months} />
            </Panel>
          ) : null}
          {units && units.byProject.length > 0 ? (
            <Panel title="Unit availability" description="Every active project you can see.">
              <UnitAvailabilityChart projects={units.byProject} />
            </Panel>
          ) : null}
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-3">
        {receivables ? (
          <Panel
            title="Overdue demands"
            description="Oldest due date first."
            action={<ViewAll href={href('/finance/invoices')} />}
          >
            {receivables.overdueDemands.length === 0 ? (
              <ListEmpty>No overdue demands. Well done.</ListEmpty>
            ) : (
              <ul className="divide-y">
                {receivables.overdueDemands.map((d) => (
                  <li key={d.invoiceId}>
                    <Link
                      href={href(`/finance/invoices/${d.invoiceId}`)}
                      className="flex items-center gap-3 rounded-md px-1 py-2.5 hover:bg-accent"
                    >
                      <ReceiptText aria-hidden className="size-4 shrink-0 text-danger-text" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-medium">
                          {d.customerName}
                        </span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {d.invoiceNumber} · {d.bookingNumber} · due {formatDate(d.dueDate)}
                        </span>
                      </span>
                      <span className="tabular shrink-0 text-[13px] font-medium">
                        {formatMoney(d.outstanding)}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        ) : null}
        {crm ? (
          <Panel
            title="My follow-ups"
            description="Due in the next seven days."
            action={<ViewAll href={href('/crm?tab=follow-ups')} />}
          >
            {crm.myFollowUps.length === 0 ? (
              <ListEmpty>No follow-ups due. You are all caught up.</ListEmpty>
            ) : (
              <ul className="divide-y">
                {crm.myFollowUps.map((f) => (
                  <li key={f.followUpId}>
                    <Link
                      href={href(`/crm/leads/${f.leadId}`)}
                      className="flex items-center gap-3 rounded-md px-1 py-2.5 hover:bg-accent"
                    >
                      <CalendarClock
                        aria-hidden
                        className={
                          f.overdue
                            ? 'size-4 shrink-0 text-danger-text'
                            : 'size-4 shrink-0 text-muted-foreground'
                        }
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-medium">{f.leadName}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {f.note ?? 'Follow up'}
                        </span>
                      </span>
                      <span
                        className={
                          f.overdue
                            ? 'shrink-0 text-xs font-medium text-danger-text'
                            : 'shrink-0 text-xs text-muted-foreground'
                        }
                      >
                        {f.overdue ? 'Overdue · ' : ''}
                        {formatDate(f.dueAt, { timeZone, withTime: true })}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        ) : null}
        {sales ? (
          <Panel
            title="Holds expiring soon"
            description="Within the next 24 hours."
            action={<ViewAll href={href('/bookings')} />}
          >
            {sales.holdsExpiringSoon.length === 0 ? (
              <ListEmpty>No holds are about to expire.</ListEmpty>
            ) : (
              <ul className="divide-y">
                {sales.holdsExpiringSoon.map((h) => (
                  <li key={h.bookingId}>
                    <Link
                      href={href(`/bookings/${h.bookingId}`)}
                      className="flex items-center gap-3 rounded-md px-1 py-2.5 hover:bg-accent"
                    >
                      <AlarmClock aria-hidden className="size-4 shrink-0 text-warning-text" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-medium">
                          {h.unitLabel} · {h.customerName}
                        </span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {h.bookingNumber}
                        </span>
                      </span>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {formatDate(h.holdExpiresAt, { timeZone, withTime: true })}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        ) : null}
      </div>
    </div>
  );
}
