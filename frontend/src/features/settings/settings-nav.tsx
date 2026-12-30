'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { PermissionKey } from '@buildora/shared';
import { workspaceHref } from '@/components/layout/navigation';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { cn } from '@/lib/utils';

const TABS: { label: string; path: string; permission: PermissionKey }[] = [
  { label: 'Members', path: '/settings/members', permission: 'org.member.view' },
  { label: 'Roles & permissions', path: '/settings/roles', permission: 'org.role.view' },
  { label: 'Audit log', path: '/settings/audit-log', permission: 'org.audit.view' },
  { label: 'Security', path: '/settings/security', permission: 'org.settings.view' },
  { label: 'Approval rules', path: '/settings/approval-rules', permission: 'org.settings.view' },
  {
    label: 'Letterhead & bank details',
    path: '/settings/profile',
    permission: 'org.settings.view',
  },
  { label: 'Lead sources', path: '/settings/lead-sources', permission: 'crm.settings.manage' },
  { label: 'Payment plans', path: '/settings/payment-plans', permission: 'payment_plan.manage' },
  { label: 'Chart of accounts', path: '/settings/accounts', permission: 'finance.account.manage' },
];

/** Tabs across the settings pages (only those the member may open; the API enforces). */
export function SettingsNav() {
  const { context, permissions } = useWorkspace();
  const pathname = usePathname();
  const slug = context.organization.slug;
  const tabs = TABS.filter((t) => permissions.has(t.permission));
  if (tabs.length === 0) return null;
  return (
    <nav aria-label="Settings" className="scrollbar-none overflow-x-auto overscroll-x-contain">
      <ul className="flex w-max min-w-full gap-1 border-b">
        {tabs.map((tab) => {
          const href = workspaceHref(slug, tab.path);
          const active = pathname === href || pathname.startsWith(`${href}/`);
          return (
            <li key={tab.path}>
              <Link
                href={href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  '-mb-px inline-flex h-10 items-center rounded-t-md border-b-2 px-3 text-[13px] font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
                  active
                    ? 'border-primary text-foreground'
                    : 'border-transparent text-muted-foreground hover:text-foreground',
                )}
              >
                {tab.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
