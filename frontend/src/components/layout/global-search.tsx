'use client';

import { Search } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from '@/components/ui/command';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { visibleNavigation, visibleQuickCreate, workspaceHref } from './navigation';

/**
 * Ctrl/⌘ + K command palette. Phase 3: jump to any permitted module or create action.
 * Record search (units, leads, customers) is added with those modules.
 */
export function GlobalSearch() {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const { context, permissions, permissionsAnywhere } = useWorkspace();
  const slug = context.organization.slug;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const go = (path: string) => {
    setOpen(false);
    router.push(workspaceHref(slug, path));
  };

  const actions = visibleQuickCreate(permissions);

  return (
    <>
      <Button
        variant="outline"
        className="w-8 shrink-0 justify-center gap-2 px-0 text-muted-foreground lg:w-60 lg:justify-start lg:px-2.5"
        onClick={() => {
          setOpen(true);
        }}
        aria-label="Search (Ctrl+K)"
      >
        <Search aria-hidden />
        <span className="hidden flex-1 text-left font-normal lg:inline">Search…</span>
        <kbd className="pointer-events-none hidden h-5 items-center rounded border bg-muted px-1.5 font-mono text-[10px] font-medium lg:inline-flex">
          Ctrl K
        </kbd>
      </Button>
      <CommandDialog
        open={open}
        onOpenChange={setOpen}
        title="Search"
        description="Jump to a page or action"
      >
        {/* This shadcn version's CommandDialog does not include <Command> itself. */}
        <Command>
          <CommandInput placeholder="Type a page or action…" />
          <CommandList className="max-h-[min(26rem,calc(100dvh-8rem))]">
            <CommandEmpty>No results.</CommandEmpty>
            {visibleNavigation(permissionsAnywhere).map((section) => (
              <CommandGroup key={section.label} heading={section.label}>
                {section.items.map((item) => (
                  <CommandItem
                    key={item.path}
                    value={`${section.label} ${item.label}`}
                    onSelect={() => {
                      go(item.path);
                    }}
                  >
                    <item.icon aria-hidden />
                    {item.label}
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
            {actions.length > 0 ? (
              <>
                <CommandSeparator />
                <CommandGroup heading="Create">
                  {actions.map((action) => (
                    <CommandItem
                      key={action.path}
                      value={`create new ${action.label}`}
                      onSelect={() => {
                        go(action.path);
                      }}
                    >
                      <action.icon aria-hidden />
                      New {action.label.toLowerCase()}
                    </CommandItem>
                  ))}
                </CommandGroup>
              </>
            ) : null}
          </CommandList>
        </Command>
      </CommandDialog>
    </>
  );
}
