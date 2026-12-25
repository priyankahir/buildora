'use client';

import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type { MyOrganizationDto, OrganizationContextDto, PermissionKey } from '@buildora/shared';

/**
 * The open workspace, as returned by GET /me/organizations/:id/context, plus the
 * list of workspaces the user can switch to.
 *
 * IMPORTANT: permissions here only decide what the UI SHOWS. Every action is
 * authorised again by the API (docs/SECURITY.md §3). Never rely on this for security.
 */
export interface WorkspaceValue {
  context: OrganizationContextDto;
  organizations: MyOrganizationDto[];
  user: { fullName: string; email: string };
}

interface WorkspaceState extends WorkspaceValue {
  /** Organization-wide permissions. */
  permissions: ReadonlySet<PermissionKey>;
  /**
   * Permissions held organization-wide OR in at least one project (project-scoped
   * roles). Use it to decide whether a module is reachable at all (navigation): a
   * member with access to one project only must still find "Projects".
   */
  permissionsAnywhere: ReadonlySet<PermissionKey>;
}

const WorkspaceContext = createContext<WorkspaceState | null>(null);

export function WorkspaceProvider({
  value,
  children,
}: {
  value: WorkspaceValue;
  children: ReactNode;
}) {
  const state = useMemo<WorkspaceState>(
    () => ({
      ...value,
      permissions: new Set(value.context.permissions),
      permissionsAnywhere: new Set([
        ...value.context.permissions,
        ...Object.values(value.context.projectPermissions).flat(),
      ]),
    }),
    [value],
  );
  return <WorkspaceContext.Provider value={state}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace(): WorkspaceState {
  const value = useContext(WorkspaceContext);
  if (!value) throw new Error('useWorkspace must be used inside <WorkspaceProvider>.');
  return value;
}

/** True when the member holds ALL of the given permissions (cosmetic check only). */
export function useCan(...required: PermissionKey[]): boolean {
  const { permissions } = useWorkspace();
  return required.every((key) => permissions.has(key));
}

/**
 * Render children only when the member holds the permission(s).
 * Cosmetic: hides actions the API would refuse anyway.
 */
export function Can({
  permission,
  children,
  fallback = null,
}: {
  permission: PermissionKey | PermissionKey[];
  children: ReactNode;
  fallback?: ReactNode;
}) {
  const allowed = useCan(...(Array.isArray(permission) ? permission : [permission]));
  return <>{allowed ? children : fallback}</>;
}
