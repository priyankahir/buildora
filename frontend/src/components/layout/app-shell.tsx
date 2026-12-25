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
          <main id="main-content" className="mx-auto w-full max-w-[1400px] flex-1 p-4 md:p-6">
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
  unreadNotifications = 0,
}: Omit<AppShellProps, 'workspace' | 'children'>) {
  const { context, organizations } = useWorkspace();
  return (
    <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center gap-2 border-b bg-card/95 px-3 backdrop-blur supports-[backdrop-filter]:bg-card/80 md:px-4">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded-md focus:bg-card focus:px-3 focus:py-2 focus:shadow"
      >
        Skip to content
      </a>
      <SidebarTrigger aria-label="Toggle navigation" />
      <Separator orientation="vertical" className="mx-1 h-5" />
      <OrganizationSwitcher
        current={context.organization}
        organizations={organizations}
        onSelect={onOrganizationChange}
      />
      {projects && onProjectChange ? (
        <ProjectSwitcher projects={projects} value={selectedProjectId} onChange={onProjectChange} />
      ) : null}
      <div className="ml-2 min-w-0 flex-1">
        <Breadcrumbs items={breadcrumbs} />
      </div>
      <div className="flex items-center gap-1.5">
        <GlobalSearch />
        <QuickCreateMenu />
        <NotificationsButton unread={unreadNotifications} />
        <UserMenu {...(onSignOut ? { onSignOut } : {})} />
      </div>
    </header>
  );
}
