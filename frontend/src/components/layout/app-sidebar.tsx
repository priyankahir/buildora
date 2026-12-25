'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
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
} from '@/components/ui/sidebar';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { BuildoraMark } from './brand';
import { visibleNavigation, workspaceHref } from './navigation';

export function AppSidebar() {
  const { context, permissions } = useWorkspace();
  const pathname = usePathname();
  const slug = context.organization.slug;
  const sections = visibleNavigation(permissions);

  return (
    <Sidebar collapsible="icon" aria-label="Main navigation">
      <SidebarHeader className="h-14 justify-center border-b">
        <Link
          href={workspaceHref(slug, '/dashboard')}
          className="flex items-center gap-2 px-1 font-semibold tracking-tight"
        >
          <BuildoraMark />
          <span className="truncate group-data-[collapsible=icon]:hidden">Buildora</span>
        </Link>
      </SidebarHeader>
      <SidebarContent>
        {sections.map((section) => (
          <SidebarGroup key={section.label}>
            <SidebarGroupLabel>{section.label}</SidebarGroupLabel>
            <SidebarMenu>
              {section.items.map((item) => {
                const href = workspaceHref(slug, item.path);
                const active = pathname === href || pathname.startsWith(`${href}/`);
                return (
                  <SidebarMenuItem key={item.path}>
                    <SidebarMenuButton asChild isActive={active} tooltip={item.label}>
                      <Link href={href} aria-current={active ? 'page' : undefined}>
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
      <SidebarFooter className="border-t text-xs text-muted-foreground group-data-[collapsible=icon]:hidden">
        <p className="px-2 py-1">One Platform. Every Project. Complete Control.</p>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
