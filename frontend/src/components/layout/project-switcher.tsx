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
          aria-label="Select project"
          className="hidden max-w-52 gap-2 md:inline-flex"
        >
          <FolderKanban aria-hidden className="text-muted-foreground" />
          <span className="truncate">{selected?.name ?? 'All projects'}</span>
          <ChevronsUpDown aria-hidden className="text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-64 p-0" align="start">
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
                  <span className="flex-1 truncate">{project.name}</span>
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
