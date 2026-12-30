'use client';

import type { ImpersonationDto } from '@buildora/shared';
import { orgKeys } from '@/features/organizations/api';
import { apiData, apiRequest } from '@/lib/api-client';
import { useApiMutation } from '@/lib/query';

/**
 * Owner "View as member". The session lives on the server (bound to this sign-in); the
 * workspace context (`context.impersonation`) says whether it is on. Starting or stopping
 * resets every cached query of the organization, so no screen keeps showing data loaded
 * with the other person's permissions.
 */
export function useStartImpersonation(organizationId: string) {
  return useApiMutation({
    mutationFn: (memberId: string) =>
      apiData<ImpersonationDto>('/organization/impersonation', {
        method: 'POST',
        body: { memberId },
        organizationId,
      }),
    onSuccess: (_data, _vars, queryClient) =>
      queryClient.resetQueries({ queryKey: orgKeys.all(organizationId) }),
  });
}

export function useStopImpersonation(organizationId: string) {
  return useApiMutation({
    mutationFn: () =>
      apiRequest<void>('/organization/impersonation', { method: 'DELETE', organizationId }),
    onSuccess: (_data, _vars, queryClient) =>
      queryClient.resetQueries({ queryKey: orgKeys.all(organizationId) }),
  });
}
