'use client';

import type { PermissionKey } from '@buildora/shared';
import { useWorkspace } from '@/features/workspace/workspace-context';

/**
 * True when the member holds the permission organization-wide OR through a role
 * granted for this project. Cosmetic only — the API checks every request.
 */
export function useCanInProject(projectId: string, ...required: PermissionKey[]): boolean {
  const { permissions, context } = useWorkspace();
  const scoped = context.projectPermissions[projectId] ?? [];
  return required.every((key) => permissions.has(key) || scoped.includes(key));
}

/** True when the member holds the permission anywhere (org-wide or in some project). */
export function useCanSomewhere(key: PermissionKey): boolean {
  const { permissions, context } = useWorkspace();
  return (
    permissions.has(key) ||
    Object.values(context.projectPermissions).some((keys) => keys.includes(key))
  );
}
