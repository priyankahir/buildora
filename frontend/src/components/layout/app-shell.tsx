'use client';

import type { ReactNode } from 'react';
import type { MyOrganizationDto } from '@buildora/shared';
import { Separator } from '@/components/ui/separator';
import { SidebarInset, SidebarProvider, SidebarTrigger } from '@/components/ui/sidebar';
import {
  WorkspaceProvider,
  useWorkspace,
  type WorkspaceValue,
} from '@/features/workspace/workspace-context';
import { AppSidebar } from './app-sidebar';
import { Breadcrumbs, type BreadcrumbEntry } from './breadcrumbs';
import { GlobalSearch } from './global-search';
import { NotificationsButton, QuickCreateMenu, UserMenu } from './header-actions';
import { OrganizationSwitcher } from './organization-switcher';
import { ProjectSwitcher, type ProjectOption } from './project-switcher';

export interface AppShellProps {
  workspace: WorkspaceValue;
  breadcrumbs?: BreadcrumbEntry[];
  projects?: ProjectOption[];
  selectedProjectId?: string | null;
  onProjectChange?: (projectId: string | null) => void;
  onOrganizationChange: (organization: MyOrganizationDto) => void;
  /** "Try with sample data" in the organization menu. */
  onTrySample?: () => void;
  onSignOut?: () => void;
  unreadNotifications?: number;
  children: ReactNode;
}

/** The authenticated workspace frame: sidebar + header + content (docs/DESIGN_SYSTEM.md §5). */
export function AppShell({ workspace, children, ...props }: AppShellProps) {
  return (
    <WorkspaceProvider value={workspace}>
      <SidebarProvider>
        <AppSidebar />
        <SidebarInset>
          <AppHeader {...props} />
          {/* Page gutter: 16px phones · 24px tablets · 32px desktop; content capped for readability. */}
          <main
            id="main-content"
            tabIndex={-1}
            className="mx-auto w-full max-w-[1440px] min-w-0 flex-1 px-4 py-5 outline-none sm:px-6 sm:py-6 lg:px-8"
          >
            {children}
          </main>
        </SidebarInset>
      </SidebarProvider>
    </WorkspaceProvider>
  );
}

function AppHeader({
  breadcrumbs = [],
  projects,
  selectedProjectId = null,
  onProjectChange,
  onOrganizationChange,
  onSignOut,
  onTrySample,
  unreadNotifications = 0,
}: Omit<AppShellProps, 'workspace' | 'children'>) {
  const { context, organizations } = useWorkspace();
  return (
    <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center gap-2 border-b bg-card px-3 sm:px-4 lg:px-6">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-card focus:px-3 focus:py-2 focus:shadow-md focus:ring-2 focus:ring-ring"
      >
        Skip to content
      </a>
      <SidebarTrigger aria-label="Toggle navigation" className="-ml-1 shrink-0" />
      <Separator orientation="vertical" className="h-5 data-vertical:self-center" />
      {/* Left: where am I. Shrinks first (names truncate) so the actions never overflow. */}
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <OrganizationSwitcher
          current={context.organization}
          organizations={organizations}
          onSelect={onOrganizationChange}
          {...(onTrySample ? { onTrySample } : {})}
        />
        {projects && onProjectChange ? (
          <ProjectSwitcher
            projects={projects}
            value={selectedProjectId}
            onChange={onProjectChange}
          />
        ) : null}
        {breadcrumbs.length > 0 ? (
          <>
            <Separator
              orientation="vertical"
              className="hidden h-5 data-vertical:self-center lg:block"
            />
            <Breadcrumbs items={breadcrumbs} />
          </>
        ) : null}
      </div>
      {/* Right: actions. Fixed size; search collapses to an icon below 1024px. */}
      <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
        <GlobalSearch />
        <QuickCreateMenu />
        <NotificationsButton unread={unreadNotifications} />
        <UserMenu {...(onSignOut ? { onSignOut } : {})} />
      </div>
    </header>
  );
}
