'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { PermissionKey } from '@buildora/shared';
import { workspaceHref } from '@/components/layout/navigation';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { cn } from '@/lib/utils';

const TABS: { label: string; path: string; anyOf: PermissionKey[]; exact?: boolean }[] = [
  { label: 'Demands', path: '/finance', anyOf: ['finance.invoice.view'], exact: true },
  { label: 'Payments', path: '/finance/payments', anyOf: ['finance.payment.view'] },
  { label: 'Bills', path: '/finance/bills', anyOf: ['finance.bill.view'] },
  {
    label: 'Vendor payments',
    path: '/finance/vendor-payments',
    anyOf: ['finance.vendor_payment.view'],
  },
  {
    label: 'Expenses',
    path: '/finance/expenses',
    anyOf: [
      'finance.expense.create',
      'finance.expense.view',
      'finance.expense.approve',
      'finance.expense.reimburse',
    ],
  },
  { label: 'Journals', path: '/finance/journals', anyOf: ['finance.journal.view'] },
  {
    label: 'Reports',
    path: '/finance/reports',
    anyOf: ['finance.report.view', 'finance.journal.view'],
  },
  {
    label: 'Fiscal years',
    path: '/finance/fiscal-years',
    anyOf: ['finance.journal.view', 'finance.period.close'],
  },
];

/** The first finance page the member may open (for /finance without demands access). */
export function firstFinancePath(permissions: ReadonlySet<PermissionKey>): string | null {
  return TABS.find((t) => t.anyOf.some((k) => permissions.has(k)))?.path ?? null;
}

/** Tabs across the finance pages (only those the member may open; the API enforces). */
export function FinanceNav() {
  const { context, permissionsAnywhere } = useWorkspace();
  const pathname = usePathname();
  const slug = context.organization.slug;
  const tabs = TABS.filter((t) => t.anyOf.some((k) => permissionsAnywhere.has(k)));
  if (tabs.length === 0) return null;
  return (
    <nav aria-label="Finance" className="scrollbar-none overflow-x-auto overscroll-x-contain">
      <ul className="flex w-max min-w-full gap-1 border-b">
        {tabs.map((tab) => {
          const href = workspaceHref(slug, tab.path);
          const active = tab.exact
            ? pathname === href || pathname.startsWith(`${href}/invoices`)
            : pathname === href || pathname.startsWith(`${href}/`);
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
