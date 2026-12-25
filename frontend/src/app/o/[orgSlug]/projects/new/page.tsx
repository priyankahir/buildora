import type { Metadata } from 'next';
import { ProjectsList } from '@/features/projects/projects-list';

export const metadata: Metadata = { title: 'New project' };

/**
 * Target of the header's "New → Project" shortcut: the projects list with the create
 * dialog already open. (Without this page, "new" would be read as a project id.)
 */
export default function NewProjectPage() {
  return <ProjectsList startCreating />;
}
