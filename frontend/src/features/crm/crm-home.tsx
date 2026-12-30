'use client';

import { Plus, Settings2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { OPEN_LEAD_STATUSES, type LeadStatus } from '@buildora/shared';
import { workspaceHref } from '@/components/layout/navigation';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useProjects } from '@/features/projects/api';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useLeadSummary, type FollowUpFilters, type LeadFilters } from './api';
import { errorText } from './errors';
import { FollowUpsTab } from './follow-ups-tab';
import { LeadFormDialog } from './lead-form-dialog';
import { LeadsTab } from './leads-tab';
import { useCanViewCrm, useCrmAccess } from './permissions';
import { PipelineSummary, type SummaryCard } from './pipeline-summary';
import { SiteVisitsTab, type SiteVisitView } from './site-visits-tab';
import type { CrmTab } from './tabs';

const ALL_PROJECTS = 'all';

/** "All projects" or one project: narrows the pipeline, the leads and the site visits. */
function ProjectScope({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (projectId: string | null) => void;
}) {
  const { context } = useWorkspace();
  const access = useCrmAccess();
  const projects = useProjects(context.organization.id);
  const options = (projects.data?.data ?? []).filter(
    (p) =>
      access.inProject(p.id, 'crm.lead.view_all') || access.inProject(p.id, 'crm.lead.view_own'),
  );
  if (options.length === 0 && value === null) return null;
  return (
    <Select
      value={value ?? ALL_PROJECTS}
      onValueChange={(v) => {
        onChange(v === ALL_PROJECTS ? null : v);
      }}
    >
      <SelectTrigger className="w-full sm:w-56" aria-label="Project">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL_PROJECTS}>All projects</SelectItem>
        {options.map((p) => (
          <SelectItem key={p.id} value={p.id}>
            {p.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

const sameStatuses = (a: readonly LeadStatus[] | undefined, b: readonly LeadStatus[]) =>
  a !== undefined && a.length === b.length && b.every((s) => a.includes(s));

/** Which summary card matches the current filters (derived, never stored separately). */
function activeCard(tab: CrmTab, filters: LeadFilters): SummaryCard | null {
  if (tab === 'site-visits') return { kind: 'visits' };
  if (tab !== 'leads') return null;
  if (filters.assignee === 'unassigned') return { kind: 'unassigned' };
  if (filters.followUp === 'overdue') return { kind: 'overdue' };
  if (filters.followUp === 'today') return { kind: 'today' };
  const only = filters.status?.length === 1 ? filters.status[0] : undefined;
  return only ? { kind: 'status', status: only } : null;
}

/**
 * CRM home: pipeline numbers, then Leads / Follow-ups / Site visits. `startCreating`
 * opens "New lead" on arrival (the /crm/leads/new shortcut); cancelling returns to /crm.
 */
export function CrmHome({
  startCreating = false,
  initialTab = 'leads',
}: {
  startCreating?: boolean;
  initialTab?: CrmTab;
}) {
  const { context } = useWorkspace();
  const router = useRouter();
  const orgId = context.organization.id;
  const slug = context.organization.slug;
  const access = useCrmAccess();
  const canView = useCanViewCrm();
  const canCreate = access.anywhere('crm.lead.create');
  const canManageSources = access.orgWide('crm.settings.manage');
  const canListProjects = access.anywhere('project.view');

  const [tab, setTab] = useState<CrmTab>(initialTab);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [filters, setFilters] = useState<LeadFilters>({});
  const [followUpFilters, setFollowUpFilters] = useState<FollowUpFilters>({
    scope: 'mine',
    status: 'PENDING',
  });
  const [visitView, setVisitView] = useState<SiteVisitView>({ view: 'upcoming', status: [] });
  const [creating, setCreating] = useState(startCreating && canCreate);
  const createdRef = useRef(false);

  const summary = useLeadSummary(orgId, projectId, canView);

  if (!canView) {
    return (
      <div className="space-y-6">
        <PageHeader title="CRM & Leads" />
        <EmptyState
          title="You do not have access to leads"
          description="Ask an administrator for a sales role (for example Sales Executive) to work with leads."
        />
      </div>
    );
  }

  const selectCard = (card: SummaryCard) => {
    const current = activeCard(tab, filters);
    const same =
      current !== null &&
      current.kind === card.kind &&
      (card.kind !== 'status' || (current.kind === 'status' && current.status === card.status));
    if (card.kind === 'visits') {
      setTab(same ? 'leads' : 'site-visits');
      if (!same) setVisitView({ view: 'upcoming', status: [] });
      return;
    }
    setTab('leads');
    if (card.kind === 'status') {
      setFilters({ ...filters, status: same ? undefined : [card.status] });
    } else if (card.kind === 'unassigned') {
      setFilters(
        same
          ? {
              ...filters,
              assignee: undefined,
              status: sameStatuses(filters.status, OPEN_LEAD_STATUSES) ? undefined : filters.status,
            }
          : { ...filters, assignee: 'unassigned', status: [...OPEN_LEAD_STATUSES] },
      );
    } else {
      setFilters({ ...filters, followUp: same ? undefined : card.kind });
    }
  };

  const followUpsDue = summary.data
    ? summary.data.overdueFollowUps + summary.data.todayFollowUps
    : 0;
  const tabs: { id: CrmTab; label: string; count?: number; urgent?: boolean }[] = [
    { id: 'leads', label: 'Leads' },
    {
      id: 'follow-ups',
      label: 'Follow-ups',
      count: followUpsDue,
      urgent: (summary.data?.overdueFollowUps ?? 0) > 0,
    },
    { id: 'site-visits', label: 'Site visits', count: summary.data?.upcomingSiteVisits ?? 0 },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="CRM & Leads"
        description="Every enquiry from first call to site visit and conversion."
        actions={
          <>
            {canManageSources ? (
              <Button variant="ghost" asChild>
                <Link href={workspaceHref(slug, '/settings/lead-sources')}>
                  <Settings2 aria-hidden /> Lead sources
                </Link>
              </Button>
            ) : null}
            {canCreate ? (
              <Button
                onClick={() => {
                  setCreating(true);
                }}
              >
                <Plus aria-hidden /> New lead
              </Button>
            ) : null}
          </>
        }
      />

      <div className="space-y-3">
        {canListProjects ? (
          <div className="flex justify-end">
            <ProjectScope value={projectId} onChange={setProjectId} />
          </div>
        ) : null}
        <PipelineSummary
          summary={summary.data}
          isLoading={summary.isPending}
          error={
            summary.isError
              ? {
                  message: errorText(summary.error, ''),
                  onRetry: () => void summary.refetch(),
                }
              : null
          }
          active={activeCard(tab, filters)}
          onSelect={selectCard}
        />
      </div>

      <Tabs
        value={tab}
        onValueChange={(value) => {
          setTab(value as CrmTab);
        }}
      >
        <TabsList aria-label="CRM sections">
          {tabs.map((t) => (
            <TabsTrigger key={t.id} value={t.id}>
              {t.label}
              {t.count ? (
                <Badge
                  variant="secondary"
                  className={cn(
                    'h-5 min-w-5 rounded-full px-1.5 tabular-nums',
                    t.urgent && 'bg-danger-soft text-danger-text',
                  )}
                >
                  {formatNumber(t.count)}
                  <span className="sr-only">{t.urgent ? ' due, some overdue' : ''}</span>
                </Badge>
              ) : null}
            </TabsTrigger>
          ))}
        </TabsList>
        {/* A minimum height keeps the page from collapsing while a tab loads. */}
        <TabsContent value="leads" className="min-h-96">
          <LeadsTab
            filters={filters}
            projectId={projectId}
            onFiltersChange={setFilters}
            onCreate={
              canCreate
                ? () => {
                    setCreating(true);
                  }
                : null
            }
          />
        </TabsContent>
        <TabsContent value="follow-ups" className="min-h-96">
          <FollowUpsTab
            filters={followUpFilters}
            onFiltersChange={setFollowUpFilters}
            projectScoped={projectId !== null}
          />
        </TabsContent>
        <TabsContent value="site-visits" className="min-h-96">
          <SiteVisitsTab view={visitView} onViewChange={setVisitView} projectId={projectId} />
        </TabsContent>
      </Tabs>

      <LeadFormDialog
        open={creating}
        lead={null}
        onClose={() => {
          setCreating(false);
          // Cancelled on /crm/leads/new: back to the plain CRM page. (After a create the
          // dialog navigates to the new lead first and calls onClose afterwards.)
          if (startCreating && !createdRef.current) {
            router.replace(workspaceHref(slug, '/crm'));
          }
        }}
        onCreated={(lead) => {
          createdRef.current = true;
          router.push(workspaceHref(slug, `/crm/leads/${lead.id}`));
        }}
      />
    </div>
  );
}
