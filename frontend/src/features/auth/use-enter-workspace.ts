'use client';

import { useQueryClient } from '@tanstack/react-query';
import type { Route } from 'next';
import { useRouter } from 'next/navigation';
import { useCallback } from 'react';
import type { MeDto, MyOrganizationDto } from '@buildora/shared';
import { workspaceHref } from '@/components/layout/navigation';
import { orgKeys } from '@/features/organizations/api';
import { apiData } from '@/lib/api-client';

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
      const organizations = await queryClient.fetchQuery({
        queryKey: orgKeys.mine,
        queryFn: () => apiData<MyOrganizationDto[]>('/me/organizations'),
      });
      const last =
        organizations.find((o) => o.id === me.lastOrganizationId) ??
        (organizations.length === 1 ? organizations[0] : undefined);
      router.replace(last ? workspaceHref(last.slug, '/dashboard') : '/select-organization');
    },
    [router, queryClient],
  );
}
