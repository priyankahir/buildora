'use client';

import { useQuery } from '@tanstack/react-query';
import type { DashboardSummaryDto } from '@buildora/shared';
import { apiData } from '@/lib/api-client';

export const dashboardKeys = {
  summary: (orgId: string) => ['org', orgId, 'dashboard'] as const,
};

/**
 * GET /organization/dashboard. Each section is null when the member may not see that
 * area; figures cover only the projects the member may see (decided by the API).
 */
export function useDashboard(organizationId: string) {
  return useQuery({
    queryKey: dashboardKeys.summary(organizationId),
    queryFn: () => apiData<DashboardSummaryDto>('/organization/dashboard', { organizationId }),
    staleTime: 60_000,
  });
}
