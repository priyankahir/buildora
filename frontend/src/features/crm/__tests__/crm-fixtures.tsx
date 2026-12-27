import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type {
  CursorPageMeta,
  FollowUpDto,
  LeadActivityDto,
  LeadDto,
  LeadSourceDto,
  LeadSummaryDto,
  PermissionKey,
  ProjectDto,
} from '@buildora/shared';
import { TooltipProvider } from '@/components/ui/tooltip';
import { sampleWorkspace } from '@/features/preview/sample-data';
import { WorkspaceProvider, type WorkspaceValue } from '@/features/workspace/workspace-context';

/** Shared sample data for the CRM screen tests (the API layer is mocked with fetch). */

export const SLUG = 'sunrise-builders';
export const LEAD_ID = '01900000-0000-7000-8000-00000000a001';
/** sampleWorkspace() is member "m1" (Priya Shah). */
export const ME = { id: 'm1', name: 'Priya Shah' };
export const NEHA = { id: '01900000-0000-7000-8000-0000000000c2', name: 'Neha Joshi' };

const HOUR = 3_600_000;
export const isoFromNow = (hours: number) => new Date(Date.now() + hours * HOUR).toISOString();

export const lead: LeadDto = {
  id: LEAD_ID,
  fullName: 'Ravi Patel',
  phone: '98123 45678',
  email: 'ravi@example.com',
  city: 'Ahmedabad',
  source: { id: '01900000-0000-7000-8000-0000000000a1', name: 'Walk-in' },
  project: null,
  preferredUnitType: 'APARTMENT',
  preferredConfiguration: '2BHK',
  budgetMin: '4000000.00',
  budgetMax: '5500000.00',
  notes: 'Wants an east-facing flat.',
  status: 'CONTACTED',
  lostReason: null,
  assignedTo: ME,
  createdBy: ME,
  customer: null,
  convertedAt: null,
  nextFollowUpAt: null,
  lastActivityAt: null,
  statusChangedAt: '2026-12-20T10:00:00.000Z',
  version: 3,
  createdAt: '2026-12-20T10:00:00.000Z',
  updatedAt: '2026-12-20T10:00:00.000Z',
};

export const sources: LeadSourceDto[] = [
  { id: '01900000-0000-7000-8000-0000000000a1', name: 'Walk-in', isActive: true, sortOrder: 1 },
  { id: '01900000-0000-7000-8000-0000000000a2', name: 'Website', isActive: true, sortOrder: 2 },
  { id: '01900000-0000-7000-8000-0000000000a3', name: 'Newspaper', isActive: false, sortOrder: 3 },
];

export const summary: LeadSummaryDto = {
  byStatus: {
    NEW: 7,
    CONTACTED: 4,
    QUALIFIED: 3,
    SITE_VISIT_SCHEDULED: 2,
    SITE_VISIT_DONE: 1,
    NEGOTIATION: 1,
    WON: 5,
    LOST: 2,
  },
  unassigned: 3,
  overdueFollowUps: 2,
  todayFollowUps: 1,
  upcomingSiteVisits: 2,
};

export const project = {
  id: '01900000-0000-7000-8000-0000000000b1',
  code: 'SKY',
  name: 'Skyline Residency',
  archivedAt: null,
} as unknown as ProjectDto;

export function activity(over: Partial<LeadActivityDto>): LeadActivityDto {
  return {
    id: 'act-1',
    leadId: LEAD_ID,
    type: 'NOTE',
    body: 'Called back, will visit on Sunday.',
    occurredAt: isoFromNow(-1),
    createdBy: ME,
    canDelete: false,
    createdAt: isoFromNow(-1),
    ...over,
  };
}

export function followUp(over: Partial<FollowUpDto>): FollowUpDto {
  return {
    id: 'fu-1',
    lead: {
      id: LEAD_ID,
      fullName: lead.fullName,
      phone: lead.phone,
      status: lead.status,
      projectId: lead.project?.id ?? null,
    },
    dueAt: isoFromNow(-2),
    note: 'Share the price sheet',
    status: 'PENDING',
    outcome: null,
    assignedTo: ME,
    createdBy: ME,
    completedBy: null,
    completedAt: null,
    createdAt: isoFromNow(-48),
    ...over,
  };
}

export function page<T>(data: T[], meta: Partial<CursorPageMeta> = {}) {
  return { data, meta: { pageSize: 25, hasMore: false, nextCursor: null, ...meta } };
}

export function json(body: unknown, status = 200) {
  return Promise.resolve(
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }),
  );
}

export const noContent = () => Promise.resolve(new Response(null, { status: 204 }));

export type Role = 'ORG_OWNER' | 'SALES_EXECUTIVE' | 'READ_ONLY';

/**
 * Renders inside the app providers as a member with `role`. `permissions` replaces the
 * organization-wide permissions; `projectPermissions` adds project-scoped ones.
 */
export function wrap(
  children: ReactNode,
  role: Role = 'ORG_OWNER',
  overrides: {
    permissions?: PermissionKey[];
    projectPermissions?: Record<string, PermissionKey[]>;
  } = {},
) {
  const base: WorkspaceValue = sampleWorkspace(role);
  const workspace: WorkspaceValue = {
    ...base,
    context: {
      ...base.context,
      permissions: overrides.permissions ?? base.context.permissions,
      projectPermissions: overrides.projectPermissions ?? base.context.projectPermissions,
    },
  };
  return (
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <TooltipProvider>
        <WorkspaceProvider value={workspace}>{children}</WorkspaceProvider>
      </TooltipProvider>
    </QueryClientProvider>
  );
}

/** Decoded URLs of the fetch calls whose path contains `fragment`. */
export function calledUrls(
  fetchMock: { mock: { calls: [string, RequestInit?][] } },
  fragment: string,
): string[] {
  return fetchMock.mock.calls
    .map(([url]) => decodeURIComponent(url).replaceAll('+', ' '))
    .filter((url) => url.includes(fragment));
}

/** Parsed JSON body of the last call to `fragment` with the given method. */
export function lastBody(
  fetchMock: { mock: { calls: [string, RequestInit?][] } },
  fragment: string,
  method: string,
): unknown {
  const call = [...fetchMock.mock.calls]
    .reverse()
    .find(([url, init]) => url.includes(fragment) && init?.method === method);
  return call?.[1]?.body ? JSON.parse(String(call[1].body)) : undefined;
}
