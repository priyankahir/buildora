'use client';

import { X } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Button } from '@/components/ui/button';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from '@/components/ui/sidebar';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { BuildoraMark } from './brand';
import { visibleNavigation, workspaceHref } from './navigation';

/**
 * Main navigation. Desktop: fixed column, collapsible to icons (tooltips show the labels).
 * Phones (< 768px): an off-canvas sheet opened from the header; it closes after navigating.
 */
export function AppSidebar() {
  const { context, permissionsAnywhere } = useWorkspace();
  const { isMobile, setOpenMobile } = useSidebar();
  const pathname = usePathname();
  const slug = context.organization.slug;
  // A module is listed when the member can use it anywhere (org-wide or in a project).
  const sections = visibleNavigation(permissionsAnywhere);
  // The most specific match wins, so /settings/roles does not also light up /settings.
  const activeHref = sections
    .flatMap((section) => section.items.map((item) => workspaceHref(slug, item.path)))
    .filter((href) => pathname === href || pathname.startsWith(`${href}/`))
    .sort((a, b) => b.length - a.length)[0];

  const closeOnMobile = () => {
    if (isMobile) setOpenMobile(false);
  };

  return (
    <Sidebar collapsible="icon" aria-label="Main navigation">
      <SidebarHeader className="h-14 shrink-0 flex-row items-center gap-2 border-b px-2 py-0">
        <Link
          href={workspaceHref(slug, '/dashboard')}
          onClick={closeOnMobile}
          className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md font-semibold tracking-tight outline-hidden focus-visible:ring-2 focus-visible:ring-sidebar-ring"
        >
          <BuildoraMark className="size-8" />
          <span className="truncate text-base group-data-[collapsible=icon]:hidden">Buildora</span>
        </Link>
        {isMobile ? (
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground"
            aria-label="Close navigation"
            onClick={() => {
              setOpenMobile(false);
            }}
          >
            <X aria-hidden />
          </Button>
        ) : null}
      </SidebarHeader>
      <SidebarContent className="py-2">
        {sections.map((section) => (
          <SidebarGroup key={section.label} className="py-1">
            <SidebarGroupLabel>{section.label}</SidebarGroupLabel>
            <SidebarMenu>
              {section.items.map((item) => {
                const href = workspaceHref(slug, item.path);
                const active = href === activeHref;
                return (
                  <SidebarMenuItem key={item.path}>
                    <SidebarMenuButton asChild isActive={active} tooltip={item.label}>
                      <Link
                        href={href}
                        aria-current={active ? 'page' : undefined}
                        onClick={closeOnMobile}
                      >
                        <item.icon aria-hidden />
                        <span>{item.label}</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                );
              })}
            </SidebarMenu>
          </SidebarGroup>
        ))}
      </SidebarContent>
      <SidebarFooter className="shrink-0 border-t px-4 py-3 group-data-[collapsible=icon]:hidden">
        <p className="text-[11px] leading-snug text-muted-foreground">
          One Platform. Every Project. Complete Control.
        </p>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
