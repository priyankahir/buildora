'use client';

import { Building2, FolderKanban, Handshake, UserPlus, UserRoundSearch, Users } from 'lucide-react';
import Link from 'next/link';
import { workspaceHref } from '@/components/layout/navigation';
import { PageHeader } from '@/components/shared/page-header';
import { StatCard } from '@/components/shared/stat-card';
import { Button } from '@/components/ui/button';
import { Can, useWorkspace } from '@/features/workspace/workspace-context';

/**
 * Phase 4 dashboard: orientation and first steps. Business KPIs (units, bookings,
 * collections) appear as their modules arrive in Phase 6.
 */
export function DashboardOverview() {
  const { context, user } = useWorkspace();
  const slug = context.organization.slug;
  const firstName = user.fullName.split(' ')[0] ?? user.fullName;

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Welcome, ${firstName}`}
        description={`${context.organization.name} · ${context.roles.join(', ')}`}
        actions={
          <Can permission="org.member.invite">
            <Button asChild>
              <Link href={workspaceHref(slug, '/settings/members')}>
                <UserPlus aria-hidden /> Invite your team
              </Link>
            </Button>
          </Can>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Projects" value="—" icon={FolderKanban} hint="Available in Phase 6" />
        <StatCard label="Units" value="—" icon={Building2} hint="Available in Phase 6" />
        <StatCard label="Leads" value="—" icon={UserRoundSearch} hint="Available in Phase 6" />
        <StatCard label="Bookings" value="—" icon={Handshake} hint="Available in Phase 6" />
      </div>

      <section className="rounded-lg border bg-card p-5">
        <h2 className="font-medium">Getting started</h2>
        <ol className="mt-3 space-y-2 text-[13px] text-muted-foreground">
          <li className="flex items-center gap-2">
            <Users aria-hidden className="size-4 text-primary" />
            Invite colleagues and give each the right role (Sales, Accounts, Site…).
          </li>
          <li className="flex items-center gap-2">
            <FolderKanban aria-hidden className="size-4 text-primary" />
            Projects, towers and units — coming next on the roadmap.
          </li>
        </ol>
      </section>
    </div>
  );
}
