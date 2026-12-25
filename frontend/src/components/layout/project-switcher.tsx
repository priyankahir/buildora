'use client';

import { Check, ChevronsUpDown, FolderKanban } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

export interface ProjectOption {
  id: string;
  name: string;
}

interface ProjectSwitcherProps {
  projects: ProjectOption[];
  /** null = all projects */
  value: string | null;
  onChange: (projectId: string | null) => void;
}

/** Narrows lists and dashboards to one project. Searchable for builders with many projects. */
export function ProjectSwitcher({ projects, value, onChange }: ProjectSwitcherProps) {
  const [open, setOpen] = useState(false);
  const selected = projects.find((p) => p.id === value);

  const choose = (id: string | null) => {
    onChange(id);
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-label={`Project: ${selected?.name ?? 'All projects'}. Select project`}
          className="w-8 shrink-0 justify-center gap-2 px-0 md:w-auto md:min-w-0 md:shrink md:max-w-52 md:justify-start md:px-2.5"
        >
          <FolderKanban aria-hidden className="text-muted-foreground" />
          <span className="hidden min-w-0 truncate md:inline">
            {selected?.name ?? 'All projects'}
          </span>
          <ChevronsUpDown aria-hidden className="hidden text-muted-foreground md:block" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-72 gap-0 p-0" align="start">
        <Command>
          <CommandInput placeholder="Search projects…" />
          <CommandList>
            <CommandEmpty>No projects found.</CommandEmpty>
            <CommandGroup>
              <CommandItem
                value="__all__ All projects"
                onSelect={() => {
                  choose(null);
                }}
              >
                <span className="flex-1">All projects</span>
                {value === null ? <Check aria-hidden className="text-primary" /> : null}
              </CommandItem>
              {projects.map((project) => (
                <CommandItem
                  key={project.id}
                  value={`${project.name} ${project.id}`}
                  onSelect={() => {
                    choose(project.id);
                  }}
                >
                  <span className="min-w-0 flex-1 truncate">{project.name}</span>
                  {value === project.id ? <Check aria-hidden className="text-primary" /> : null}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
