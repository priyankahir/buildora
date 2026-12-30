'use client';

import { useQueryClient } from '@tanstack/react-query';
import type { Route } from 'next';
import { useRouter } from 'next/navigation';
import { useCallback } from 'react';
import type { MeDto } from '@buildora/shared';
import { workspaceHref } from '@/components/layout/navigation';
import { myOrganizationsQuery } from '@/features/organizations/api';

/** After sign-in: go to `next`, else the last-used workspace, else the workspace picker. */
export function useEnterWorkspace() {
  const router = useRouter();
  const queryClient = useQueryClient();
  return useCallback(
    async (me: MeDto, next: Route | null) => {
      if (next) {
        router.replace(next);
        return;
      }
      const organizations = await queryClient.fetchQuery(myOrganizationsQuery());
      const last =
        organizations.find((o) => o.id === me.lastOrganizationId) ??
        (organizations.length === 1 ? organizations[0] : undefined);
      router.replace(last ? workspaceHref(last.slug, '/dashboard') : '/select-organization');
    },
    [router, queryClient],
  );
}
