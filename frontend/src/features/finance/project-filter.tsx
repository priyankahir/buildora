'use client';

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useProjects } from '@/features/projects/api';
import { useWorkspace } from '@/features/workspace/workspace-context';

export const ALL_PROJECTS = 'all';

/** "All projects" or one project, for list toolbars. */
export function ProjectFilter({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const { context } = useWorkspace();
  const projects = useProjects(context.organization.id);
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label="Project" className="w-full sm:w-48">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL_PROJECTS}>All projects</SelectItem>
        {(projects.data?.data ?? []).map((p) => (
          <SelectItem key={p.id} value={p.id}>
            {p.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
