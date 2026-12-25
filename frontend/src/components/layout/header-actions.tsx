'use client';

import { Bell, LogOut, Plus, UserRound, MonitorSmartphone } from 'lucide-react';
import Link from 'next/link';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { initials } from '@/lib/format';
import { EmptyState } from '../shared/states';
import { visibleQuickCreate, workspaceHref } from './navigation';

export function QuickCreateMenu() {
  const { context, permissions } = useWorkspace();
  const actions = visibleQuickCreate(permissions);
  if (actions.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="default" aria-label="Create new">
          <Plus aria-hidden />
          <span className="hidden sm:inline">New</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuLabel className="text-xs text-muted-foreground">Create</DropdownMenuLabel>
        {actions.map((action) => (
          <DropdownMenuItem key={action.path} asChild>
            <Link href={workspaceHref(context.organization.slug, action.path)}>
              <action.icon aria-hidden />
              {action.label}
            </Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function NotificationsButton({ unread = 0 }: { unread?: number }) {
  const label = unread > 0 ? `Notifications, ${unread} unread` : 'Notifications';
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={label} className="relative">
          <Bell aria-hidden />
          {unread > 0 ? (
            <span className="absolute top-1 right-1 flex min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[10px] leading-4 font-semibold text-white">
              {unread > 9 ? '9+' : unread}
            </span>
          ) : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0">
        <div className="border-b px-4 py-3 font-medium">Notifications</div>
        <EmptyState
          title="You're all caught up"
          description="New approvals, reminders and updates appear here."
          className="py-8"
        />
      </PopoverContent>
    </Popover>
  );
}

export function UserMenu({ onSignOut }: { onSignOut?: () => void }) {
  const { user, context } = useWorkspace();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="rounded-full"
          aria-label={`Account: ${user.fullName}`}
        >
          <Avatar className="size-7">
            <AvatarFallback className="bg-secondary text-[11px] font-semibold text-primary">
              {initials(user.fullName)}
            </AvatarFallback>
          </Avatar>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel className="font-normal">
          <p className="truncate font-medium">{user.fullName}</p>
          <p className="truncate text-xs text-muted-foreground">{user.email}</p>
          <p className="mt-1 truncate text-xs text-muted-foreground">{context.roles.join(', ')}</p>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href={workspaceHref(context.organization.slug, '/account')}>
            <UserRound aria-hidden />
            Account & security
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link href={workspaceHref(context.organization.slug, '/account')}>
            <MonitorSmartphone aria-hidden />
            Sessions & devices
          </Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={!onSignOut} onSelect={onSignOut}>
          <LogOut aria-hidden />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
