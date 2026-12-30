'use client';

import { useQuery } from '@tanstack/react-query';
import type { DashboardSummaryDto } from '@buildora/shared';
import { apiData } from '@/lib/api-client';
import { tenantKeys } from '@/lib/query';

export const dashboardKeys = {
  summary: tenantKeys.dashboard,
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
