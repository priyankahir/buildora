'use client';

import { Check, ChevronsUpDown, FlaskConical, Plus } from 'lucide-react';
import type { MyOrganizationDto } from '@buildora/shared';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { initials } from '@/lib/format';

interface OrganizationSwitcherProps {
  current: { id: string; name: string };
  organizations: MyOrganizationDto[];
  onSelect: (organization: MyOrganizationDto) => void;
  onCreate?: () => void;
  onTrySample?: () => void;
}

/**
 * Switch workspace. Choosing an organization only changes WHICH workspace the UI
 * asks for; the API verifies membership on every request (docs/TENANT_ISOLATION.md §3).
 */
export function OrganizationSwitcher({
  current,
  organizations,
  onSelect,
  onCreate,
  onTrySample,
}: OrganizationSwitcherProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          className="max-w-44 min-w-0 shrink justify-start gap-2 px-1.5 sm:max-w-56"
          aria-label={`Organization: ${current.name}. Switch organization`}
        >
          <span className="flex size-6 shrink-0 items-center justify-center rounded bg-secondary text-[11px] font-semibold text-primary">
            {initials(current.name)}
          </span>
          <span className="min-w-0 truncate font-medium">{current.name}</span>
          <ChevronsUpDown aria-hidden className="ml-auto text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-72">
        <DropdownMenuLabel className="text-xs text-muted-foreground">
          Organizations
        </DropdownMenuLabel>
        {organizations.map((org) => {
          const isCurrent = org.id === current.id;
          return (
            <DropdownMenuItem
              key={org.id}
              onSelect={() => {
                if (!isCurrent) onSelect(org);
              }}
              aria-current={isCurrent ? 'true' : undefined}
            >
              <span className="flex size-6 shrink-0 items-center justify-center rounded bg-muted text-[11px] font-semibold">
                {initials(org.name)}
              </span>
              <span className="min-w-0 flex-1 truncate">{org.name}</span>
              {isCurrent ? <Check aria-hidden className="text-primary" /> : null}
            </DropdownMenuItem>
          );
        })}
        {onTrySample ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onTrySample}>
              <FlaskConical aria-hidden />
              Try with sample data
            </DropdownMenuItem>
          </>
        ) : null}
        {onCreate ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onCreate}>
              <Plus aria-hidden />
              Create organization
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
