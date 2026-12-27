'use client';

import {
  ArrowLeft,
  ArrowUpRight,
  CalendarPlus,
  Mail,
  MapPinPlus,
  MessageCircle,
  MoreHorizontal,
  Pencil,
  Phone,
  Repeat,
  ShieldAlert,
  Trash2,
  UserPlus,
  UserRoundCheck,
  UserRoundSearch,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { CRM_LABELS, type FollowUpDto, type LeadDto } from '@buildora/shared';
import { workspaceHref } from '@/components/layout/navigation';
import { ConfirmationDialog } from '@/components/shared/confirmation-dialog';
import { DetailList } from '@/components/shared/details-drawer';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState, ErrorState } from '@/components/shared/states';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { formatDate } from '@/lib/format';
import { useDeleteLead, useLead, useLeadFollowUps, useLeadSiteVisits } from './api';
import { LeadStatusBadge } from './badges';
import { ConvertLeadDialog } from './convert-lead-dialog';
import { errorText, isForbidden, isNotFound } from './errors';
import { formatBudget, formatPreference, mailtoHref, telHref, whatsappHref } from './format';
import { FollowUpItem, SiteVisitItem } from './items';
import { AssignLeadDialog, ChangeStatusDialog } from './lead-dialogs';
import { LeadFormDialog } from './lead-form-dialog';
import { LeadTimeline } from './lead-timeline';
import { useLeadPermissions, type LeadPermissions } from './permissions';
import { formatWhen, useNow, useOrgTimeZone } from './time';
import {
  CompleteFollowUpDialog,
  ScheduleFollowUpDialog,
  ScheduleSiteVisitDialog,
  SiteVisitUpdateDialog,
  type FollowUpAction,
  type SiteVisitAction,
} from './work-dialogs';

type DialogKind = 'edit' | 'status' | 'assign' | 'follow-up' | 'visit' | 'convert' | 'delete';

/** Done/cancelled follow-ups shown before "Show all". */
const HISTORY_PREVIEW = 3;

function Panel({
  id,
  title,
  action,
  children,
}: {
  id: string;
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="min-w-0 overflow-hidden rounded-lg border bg-card">
      <div className="flex items-center justify-between gap-2 border-b px-4 py-2.5">
        <h2 id={id} className="text-sm font-medium">
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function PanelMessage({ children }: { children: ReactNode }) {
  return <p className="px-4 py-4 text-[13px] text-muted-foreground">{children}</p>;
}

function ContactButtons({ lead }: { lead: LeadDto }) {
  const tel = telHref(lead.phone);
  const wa = whatsappHref(lead.phone);
  return (
    <div className="flex flex-wrap gap-2">
      {tel ? (
        <Button variant="outline" size="sm" asChild>
          <a href={tel}>
            <Phone aria-hidden /> Call {lead.phone}
          </a>
        </Button>
      ) : null}
      {wa ? (
        <Button variant="outline" size="sm" asChild>
          <a href={wa} target="_blank" rel="noopener noreferrer">
            <MessageCircle aria-hidden /> WhatsApp
            <span className="sr-only">(opens in a new tab)</span>
          </a>
        </Button>
      ) : null}
      {lead.email ? (
        <Button variant="outline" size="sm" asChild>
          <a href={mailtoHref(lead.email)}>
            <Mail aria-hidden /> Email
          </a>
        </Button>
      ) : null}
    </div>
  );
}

function DetailsCard({ lead }: { lead: LeadDto }) {
  const now = useNow();
  const timeZone = useOrgTimeZone();
  return (
    <Panel id="lead-details-heading" title="Details">
      <div className="space-y-4 px-4 py-4">
        <DetailList
          items={[
            { label: 'Phone', value: lead.phone },
            { label: 'Email', value: lead.email ?? '—' },
            { label: 'City', value: lead.city ?? '—' },
            { label: 'Project', value: lead.project?.name ?? 'Not chosen yet' },
            { label: 'Looking for', value: formatPreference(lead) },
            { label: 'Budget', value: formatBudget(lead) },
            { label: 'Source', value: lead.source?.name ?? 'Not known' },
            { label: 'Assigned to', value: lead.assignedTo?.name ?? 'Unassigned' },
            {
              label: 'Status since',
              value: formatDate(lead.statusChangedAt, { timeZone }),
            },
            {
              label: 'Last activity',
              value: lead.lastActivityAt ? formatWhen(lead.lastActivityAt, now, timeZone) : '—',
            },
            {
              label: 'Created',
              value: `${formatDate(lead.createdAt, { timeZone })} by ${lead.createdBy.name}`,
            },
          ]}
        />
        {lead.status === 'LOST' && lead.lostReason ? (
          <p className="rounded-md bg-danger-soft px-3 py-2 text-[13px] text-danger-text">
            <span className="font-medium">Lost: </span>
            {lead.lostReason}
          </p>
        ) : null}
        {lead.notes ? (
          <div className="space-y-1">
            <h3 className="text-[13px] font-medium">Notes</h3>
            <p className="text-[13px] break-words whitespace-pre-wrap text-muted-foreground">
              {lead.notes}
            </p>
          </div>
        ) : null}
      </div>
    </Panel>
  );
}

function FollowUpsPanel({
  lead,
  perms,
  onSchedule,
}: {
  lead: LeadDto;
  perms: LeadPermissions;
  onSchedule: () => void;
}) {
  const { context } = useWorkspace();
  const followUps = useLeadFollowUps(context.organization.id, lead.id);
  const [action, setAction] = useState<{ id: string; mode: FollowUpAction } | null>(null);
  const [showAll, setShowAll] = useState(false);
  const all = followUps.data ?? [];
  const pending = all.filter((f) => f.status === 'PENDING');
  const history = all.filter((f) => f.status !== 'PENDING');
  const visibleHistory = showAll ? history : history.slice(0, HISTORY_PREVIEW);
  const selected = action ? (all.find((f) => f.id === action.id) ?? null) : null;

  const renderItem = (f: FollowUpDto) => (
    <FollowUpItem
      key={f.id}
      followUp={f}
      showLead={false}
      showAssignee
      canAct={perms.canEdit}
      onAction={(mode) => {
        setAction({ id: f.id, mode });
      }}
    />
  );

  return (
    <Panel
      id="lead-follow-ups-heading"
      title="Follow-ups"
      action={
        perms.canScheduleFollowUp ? (
          <Button size="sm" variant="outline" onClick={onSchedule}>
            <CalendarPlus aria-hidden /> Schedule
          </Button>
        ) : null
      }
    >
      {followUps.isPending ? (
        <div className="p-4">
          <Skeleton className="h-14" />
        </div>
      ) : followUps.isError ? (
        <ErrorState
          className="py-6"
          message={errorText(followUps.error, 'Could not load follow-ups.')}
          onRetry={() => void followUps.refetch()}
        />
      ) : all.length === 0 ? (
        <PanelMessage>
          No follow-ups yet.
          {perms.canScheduleFollowUp
            ? ' Schedule the next call so this lead does not go cold.'
            : ''}
        </PanelMessage>
      ) : (
        <>
          {pending.length === 0 ? <PanelMessage>Nothing pending.</PanelMessage> : null}
          <ul className="divide-y" aria-label="Follow-ups">
            {pending.map(renderItem)}
            {visibleHistory.map(renderItem)}
          </ul>
          {history.length > HISTORY_PREVIEW ? (
            <div className="border-t px-4 py-2 text-center">
              <Button
                variant="ghost"
                size="sm"
                aria-expanded={showAll}
                onClick={() => {
                  setShowAll(!showAll);
                }}
              >
                {showAll ? 'Show fewer' : `Show all ${history.length} past follow-ups`}
              </Button>
            </div>
          ) : null}
        </>
      )}
      <CompleteFollowUpDialog
        followUp={selected}
        mode={action?.mode ?? 'DONE'}
        onClose={() => {
          setAction(null);
        }}
      />
    </Panel>
  );
}

function SiteVisitsPanel({
  lead,
  perms,
  onSchedule,
}: {
  lead: LeadDto;
  perms: LeadPermissions;
  onSchedule: () => void;
}) {
  const { context } = useWorkspace();
  const visits = useLeadSiteVisits(context.organization.id, lead.id);
  const [action, setAction] = useState<{ id: string; mode: SiteVisitAction } | null>(null);
  const all = visits.data ?? [];
  const selected = action ? (all.find((v) => v.id === action.id) ?? null) : null;

  return (
    <Panel
      id="lead-site-visits-heading"
      title="Site visits"
      action={
        perms.canScheduleVisit ? (
          <Button size="sm" variant="outline" onClick={onSchedule}>
            <MapPinPlus aria-hidden /> Schedule
          </Button>
        ) : null
      }
    >
      {visits.isPending ? (
        <div className="p-4">
          <Skeleton className="h-14" />
        </div>
      ) : visits.isError ? (
        <ErrorState
          className="py-6"
          message={errorText(visits.error, 'Could not load site visits.')}
          onRetry={() => void visits.refetch()}
        />
      ) : all.length === 0 ? (
        <PanelMessage>No site visits yet.</PanelMessage>
      ) : (
        <ul className="divide-y" aria-label="Site visits">
          {all.map((v) => (
            <SiteVisitItem
              key={v.id}
              visit={v}
              showLead={false}
              canAct={perms.canManageVisits}
              onAction={(mode) => {
                setAction({ id: v.id, mode });
              }}
            />
          ))}
        </ul>
      )}
      <SiteVisitUpdateDialog
        visit={selected}
        mode={action?.mode ?? 'COMPLETED'}
        onClose={() => {
          setAction(null);
        }}
      />
    </Panel>
  );
}

function CustomerPanel({
  lead,
  perms,
  onConvert,
}: {
  lead: LeadDto;
  perms: LeadPermissions;
  onConvert: () => void;
}) {
  const { context } = useWorkspace();
  const timeZone = useOrgTimeZone();
  const canConvert = perms.canConvertNew || perms.canConvertExisting;
  if (!lead.customer && !canConvert) return null;
  return (
    <Panel id="lead-customer-heading" title="Customer">
      {lead.customer ? (
        <div className="flex items-start gap-3 px-4 py-4">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-success-soft text-success-text">
            <UserRoundCheck aria-hidden className="size-4" />
          </span>
          <div className="min-w-0 space-y-0.5 text-[13px]">
            {perms.canViewCustomers ? (
              <Link
                href={workspaceHref(context.organization.slug, `/customers/${lead.customer.id}`)}
                className="inline-flex items-center gap-1 font-medium hover:text-primary hover:underline"
              >
                {lead.customer.fullName}
                <ArrowUpRight aria-hidden className="size-3.5" />
              </Link>
            ) : (
              <p className="font-medium">{lead.customer.fullName}</p>
            )}
            <p className="text-muted-foreground">
              <span className="font-mono">{lead.customer.customerCode}</span>
              {lead.convertedAt ? ` · converted ${formatDate(lead.convertedAt, { timeZone })}` : ''}
            </p>
          </div>
        </div>
      ) : (
        <div className="space-y-3 px-4 py-4 text-[13px]">
          <p className="text-muted-foreground">
            Ready to book? Convert this lead into a customer to record KYC and start a booking.
          </p>
          <Button size="sm" onClick={onConvert}>
            <UserRoundCheck aria-hidden /> Convert to customer
          </Button>
        </div>
      )}
    </Panel>
  );
}

function DetailSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading lead">
      <Skeleton className="h-4 w-24" />
      <Skeleton className="h-9 w-72" />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <div className="space-y-6">
          <Skeleton className="h-72" />
          <Skeleton className="h-32" />
        </div>
        <Skeleton className="h-96" />
      </div>
    </div>
  );
}

/** One lead: details, follow-ups, site visits, customer link and the activity timeline. */
export function LeadDetail({ leadId }: { leadId: string }) {
  const { context } = useWorkspace();
  const router = useRouter();
  const orgId = context.organization.id;
  const slug = context.organization.slug;
  const lead = useLead(orgId, leadId);
  const perms = useLeadPermissions(lead.data);
  const remove = useDeleteLead(orgId);
  const [dialog, setDialog] = useState<DialogKind | null>(null);
  const crmHref = workspaceHref(slug, '/crm');
  const backLink = (
    <Link
      href={crmHref}
      className="inline-flex items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft aria-hidden className="size-4" /> All leads
    </Link>
  );

  if (lead.isPending) return <DetailSkeleton />;
  if (lead.isError) {
    if (isNotFound(lead.error) || isForbidden(lead.error)) {
      const forbidden = isForbidden(lead.error);
      return (
        <div className="space-y-6">
          {backLink}
          <EmptyState
            icon={forbidden ? ShieldAlert : UserRoundSearch}
            title={forbidden ? 'You cannot open this lead' : 'Lead not found'}
            description={
              forbidden
                ? 'Your role does not include access to leads.'
                : 'It does not exist, was deleted, or is not assigned to you.'
            }
            action={
              <Button asChild variant="outline">
                <Link href={crmHref}>Back to leads</Link>
              </Button>
            }
          />
        </div>
      );
    }
    return (
      <div className="space-y-6">
        {backLink}
        <ErrorState
          message={errorText(lead.error, 'Could not load the lead.')}
          onRetry={() => void lead.refetch()}
        />
      </div>
    );
  }

  const l = lead.data;
  const close = () => {
    setDialog(null);
  };
  const moreActions =
    perms.canAssign ||
    perms.canScheduleFollowUp ||
    perms.canScheduleVisit ||
    perms.canConvertNew ||
    perms.canConvertExisting ||
    perms.canDelete;

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        {backLink}
        <PageHeader
          title={l.fullName}
          description={[l.city, l.project?.name, l.source ? `via ${l.source.name}` : null]
            .filter(Boolean)
            .join(' · ')}
          actions={
            perms.canChangeStatus || perms.canEdit || moreActions ? (
              <>
                {perms.canLogActivity ? (
                  <Button variant="outline" asChild className="lg:hidden">
                    <a href="#log-activity">Log activity</a>
                  </Button>
                ) : null}
                {perms.canChangeStatus ? (
                  <Button
                    variant="outline"
                    onClick={() => {
                      setDialog('status');
                    }}
                  >
                    <Repeat aria-hidden /> Change status
                  </Button>
                ) : null}
                {perms.canEdit ? (
                  <Button
                    variant="outline"
                    onClick={() => {
                      setDialog('edit');
                    }}
                  >
                    <Pencil aria-hidden /> Edit
                  </Button>
                ) : null}
                {moreActions ? (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon" aria-label="More actions">
                        <MoreHorizontal />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-52">
                      {perms.canAssign ? (
                        <DropdownMenuItem
                          onSelect={() => {
                            setDialog('assign');
                          }}
                        >
                          <UserPlus aria-hidden /> {l.assignedTo ? 'Reassign' : 'Assign'}
                        </DropdownMenuItem>
                      ) : null}
                      {perms.canScheduleFollowUp ? (
                        <DropdownMenuItem
                          onSelect={() => {
                            setDialog('follow-up');
                          }}
                        >
                          <CalendarPlus aria-hidden /> Schedule follow-up
                        </DropdownMenuItem>
                      ) : null}
                      {perms.canScheduleVisit ? (
                        <DropdownMenuItem
                          onSelect={() => {
                            setDialog('visit');
                          }}
                        >
                          <MapPinPlus aria-hidden /> Schedule site visit
                        </DropdownMenuItem>
                      ) : null}
                      {perms.canConvertNew || perms.canConvertExisting ? (
                        <DropdownMenuItem
                          onSelect={() => {
                            setDialog('convert');
                          }}
                        >
                          <UserRoundCheck aria-hidden /> Convert to customer
                        </DropdownMenuItem>
                      ) : null}
                      {perms.canDelete ? (
                        <>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            variant="destructive"
                            onSelect={() => {
                              setDialog('delete');
                            }}
                          >
                            <Trash2 aria-hidden /> Delete lead
                          </DropdownMenuItem>
                        </>
                      ) : null}
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : null}
              </>
            ) : null
          }
        />
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[13px] text-muted-foreground">
          <LeadStatusBadge status={l.status} />
          <span>{l.assignedTo ? `Assigned to ${l.assignedTo.name}` : 'Unassigned'}</span>
          {l.customer ? (
            <span className="font-medium text-success-text">
              Customer {l.customer.customerCode}
            </span>
          ) : null}
        </div>
        <ContactButtons lead={l} />
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] xl:grid-cols-[minmax(0,24rem)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-6">
          <FollowUpsPanel
            lead={l}
            perms={perms}
            onSchedule={() => {
              setDialog('follow-up');
            }}
          />
          <SiteVisitsPanel
            lead={l}
            perms={perms}
            onSchedule={() => {
              setDialog('visit');
            }}
          />
          <CustomerPanel
            lead={l}
            perms={perms}
            onConvert={() => {
              setDialog('convert');
            }}
          />
          <DetailsCard lead={l} />
        </div>
        <LeadTimeline lead={l} canLog={perms.canLogActivity} />
      </div>

      <LeadFormDialog open={dialog === 'edit'} lead={l} onClose={close} />
      <ChangeStatusDialog lead={l} open={dialog === 'status'} onClose={close} />
      <AssignLeadDialog lead={l} open={dialog === 'assign'} onClose={close} />
      <ScheduleFollowUpDialog lead={l} open={dialog === 'follow-up'} onClose={close} />
      <ScheduleSiteVisitDialog lead={l} open={dialog === 'visit'} onClose={close} />
      {perms.canConvertNew || perms.canConvertExisting ? (
        <ConvertLeadDialog
          lead={l}
          open={dialog === 'convert'}
          allowNew={perms.canConvertNew}
          allowExisting={perms.canConvertExisting}
          onClose={close}
        />
      ) : null}
      <ConfirmationDialog
        open={dialog === 'delete'}
        onOpenChange={(open) => {
          if (!open) close();
        }}
        tone="danger"
        title={`Delete ${l.fullName}?`}
        description={`The lead disappears from every list and its pending follow-ups are cancelled. Its history stays in the audit log. Current status: ${CRM_LABELS.leadStatus[l.status]}.`}
        confirmLabel="Delete lead"
        onConfirm={async () => {
          try {
            await remove.mutateAsync(l.id);
            toast.success('Lead deleted');
            router.push(crmHref);
          } catch (e) {
            toast.error(errorText(e, 'Could not delete the lead.'));
            throw e;
          }
        }}
      />
    </div>
  );
}
