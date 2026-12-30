'use client';

import { Bell, LogOut, Monitor, Moon, Plus, Sun, UserRound } from 'lucide-react';
import Link from 'next/link';
import { useTheme } from 'next-themes';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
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
        {/* Icon-only on phones; "New" label from the small breakpoint up. */}
        <Button aria-label="Create new" className="w-8 px-0 sm:w-auto sm:px-2.5">
          <Plus aria-hidden />
          <span className="hidden sm:inline">New</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel>Create</DropdownMenuLabel>
        <DropdownMenuGroup>
          {actions.map((action) => (
            <DropdownMenuItem key={action.path} asChild>
              <Link href={workspaceHref(context.organization.slug, action.path)}>
                <action.icon aria-hidden className="text-muted-foreground" />
                {action.label}
              </Link>
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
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
            <span className="absolute top-0.5 right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] leading-none font-semibold text-destructive-foreground ring-2 ring-card">
              {unread > 9 ? '9+' : unread}
            </span>
          ) : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 gap-0 p-0">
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

const THEMES = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'Device setting', icon: Monitor },
] as const;

/** Light, dark or follow the device; remembered in this browser (next-themes). */
function ThemeChoice() {
  const { theme, setTheme } = useTheme();
  return (
    <>
      <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
        Theme
      </DropdownMenuLabel>
      <DropdownMenuRadioGroup value={theme ?? 'system'} onValueChange={setTheme}>
        {THEMES.map(({ value, label, icon: Icon }) => (
          <DropdownMenuRadioItem
            key={value}
            value={value}
            // Keep the menu open so the change can be seen and undone.
            onSelect={(event) => event.preventDefault()}
          >
            <Icon aria-hidden className="text-muted-foreground" />
            {label}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </>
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
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel className="flex items-center gap-3 px-2 py-2 font-normal text-foreground">
          <Avatar className="size-9">
            <AvatarFallback className="bg-secondary text-xs font-semibold text-primary">
              {initials(user.fullName)}
            </AvatarFallback>
          </Avatar>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">{user.fullName}</span>
            <span className="block truncate text-xs text-muted-foreground">{user.email}</span>
          </span>
        </DropdownMenuLabel>
        {context.roles.length > 0 ? (
          <div className="flex flex-wrap gap-1 px-2 pb-2">
            <span className="sr-only">Roles:</span>
            {context.roles.map((role) => (
              <span
                key={role}
                className="max-w-full truncate rounded-md bg-secondary px-1.5 py-0.5 text-[11px] font-medium text-secondary-foreground"
              >
                {role}
              </span>
            ))}
          </div>
        ) : null}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href={workspaceHref(context.organization.slug, '/account')}>
            <UserRound aria-hidden className="text-muted-foreground" />
            My profile
          </Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <ThemeChoice />
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={!onSignOut} onSelect={onSignOut}>
          <LogOut aria-hidden />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
