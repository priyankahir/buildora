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
  const { context, permissions } = useWorkspace();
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
        className="w-9 justify-start gap-2 px-2 text-muted-foreground sm:w-56"
        onClick={() => {
          setOpen(true);
        }}
        aria-label="Search (Ctrl+K)"
      >
        <Search aria-hidden />
        <span className="hidden flex-1 text-left sm:inline">Search…</span>
        <kbd className="pointer-events-none hidden rounded border bg-muted px-1.5 font-mono text-[10px] sm:inline">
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
          <CommandList>
            <CommandEmpty>No results.</CommandEmpty>
            {visibleNavigation(permissions).map((section) => (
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
