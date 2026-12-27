'use client';

import { Check, MoreHorizontal, Phone, X } from 'lucide-react';
import Link from 'next/link';
import type { FollowUpDto, SiteVisitDto } from '@buildora/shared';
import { workspaceHref } from '@/components/layout/navigation';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { cn } from '@/lib/utils';
import { DueBadge, FollowUpStatusBadge, LeadStatusBadge, SiteVisitStatusBadge } from './badges';
import { telHref } from './format';
import { dueState, formatDateTime, formatWhen, useNow, useOrgTimeZone } from './time';
import type { FollowUpAction, SiteVisitAction } from './work-dialogs';

function LeadLink({ lead }: { lead: { id: string; fullName: string; phone: string } }) {
  const { context } = useWorkspace();
  const tel = telHref(lead.phone);
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
      <Link
        href={workspaceHref(context.organization.slug, `/crm/leads/${lead.id}`)}
        className="truncate font-medium hover:text-primary hover:underline"
      >
        {lead.fullName}
      </Link>
      {tel ? (
        <a
          href={tel}
          className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
          aria-label={`Call ${lead.fullName} on ${lead.phone}`}
        >
          <Phone aria-hidden className="size-3" />
          {lead.phone}
        </a>
      ) : (
        <span className="text-xs text-muted-foreground">{lead.phone}</span>
      )}
    </span>
  );
}

/** One follow-up: when, with whom, what for, and Done/Cancel while pending. */
export function FollowUpItem({
  followUp,
  showLead,
  showAssignee,
  canAct,
  onAction,
}: {
  followUp: FollowUpDto;
  showLead: boolean;
  showAssignee: boolean;
  canAct: boolean;
  onAction: (action: FollowUpAction) => void;
}) {
  const now = useNow();
  const timeZone = useOrgTimeZone();
  const pending = followUp.status === 'PENDING';
  const state = pending ? dueState(followUp.dueAt, now, timeZone) : null;

  return (
    <li className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <time
            dateTime={followUp.dueAt}
            title={formatDateTime(followUp.dueAt, timeZone)}
            className={cn(
              'text-[13px] font-medium tabular-nums',
              state === 'overdue' && 'text-danger-text',
            )}
          >
            {formatWhen(followUp.dueAt, now, timeZone)}
          </time>
          {state ? <DueBadge state={state} /> : <FollowUpStatusBadge status={followUp.status} />}
          {showLead ? <LeadStatusBadge status={followUp.lead.status} /> : null}
        </div>
        {showLead ? <LeadLink lead={followUp.lead} /> : null}
        {followUp.note ? (
          <p className="text-[13px] break-words whitespace-pre-wrap">{followUp.note}</p>
        ) : null}
        {followUp.outcome ? (
          <p className="text-[13px] break-words whitespace-pre-wrap text-muted-foreground">
            <span className="font-medium text-foreground">
              {followUp.status === 'CANCELLED' ? 'Reason: ' : 'Outcome: '}
            </span>
            {followUp.outcome}
          </p>
        ) : null}
        <p className="text-xs text-muted-foreground">
          {showAssignee || !pending ? `For ${followUp.assignedTo.name}` : null}
          {!pending && followUp.completedBy
            ? ` · ${followUp.status === 'DONE' ? 'done' : 'cancelled'} by ${followUp.completedBy.name}${
                followUp.completedAt ? `, ${formatWhen(followUp.completedAt, now, timeZone)}` : ''
              }`
            : null}
        </p>
      </div>
      {pending && canAct ? (
        <div className="flex shrink-0 gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              onAction('DONE');
            }}
            aria-label={`Mark follow-up with ${followUp.lead.fullName} done`}
          >
            <Check aria-hidden /> Done
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              onAction('CANCELLED');
            }}
            aria-label={`Cancel follow-up with ${followUp.lead.fullName}`}
          >
            <X aria-hidden /> Cancel
          </Button>
        </div>
      ) : null}
    </li>
  );
}

/** One site visit: when, which project, who shows it, and the outcome actions. */
export function SiteVisitItem({
  visit,
  showLead,
  canAct,
  onAction,
}: {
  visit: SiteVisitDto;
  showLead: boolean;
  canAct: boolean;
  onAction: (action: SiteVisitAction) => void;
}) {
  const now = useNow();
  const timeZone = useOrgTimeZone();
  const scheduled = visit.status === 'SCHEDULED';
  const needsUpdate = scheduled && Date.parse(visit.scheduledAt) < now;

  return (
    <li className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <time
            dateTime={visit.scheduledAt}
            title={formatDateTime(visit.scheduledAt, timeZone)}
            className="text-[13px] font-medium tabular-nums"
          >
            {formatWhen(visit.scheduledAt, now, timeZone)}
          </time>
          <SiteVisitStatusBadge status={visit.status} />
          {needsUpdate ? (
            <span className="text-xs font-medium text-warning-text">Outcome not recorded</span>
          ) : null}
        </div>
        {showLead ? <LeadLink lead={visit.lead} /> : null}
        <p className="text-[13px]">
          <span className="font-medium">{visit.project.name}</span>
          <span className="text-muted-foreground">
            {visit.conductedBy ? ` · shown by ${visit.conductedBy.name}` : ''}
          </span>
        </p>
        {visit.feedback ? (
          <p className="text-[13px] break-words whitespace-pre-wrap text-muted-foreground">
            <span className="font-medium text-foreground">Feedback: </span>
            {visit.feedback}
          </p>
        ) : null}
      </div>
      {scheduled && canAct ? (
        <div className="flex shrink-0 gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              onAction('COMPLETED');
            }}
            aria-label={`Mark site visit of ${visit.lead.fullName} completed`}
          >
            <Check aria-hidden /> Completed
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={`More actions for the site visit of ${visit.lead.fullName}`}
              >
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                onSelect={() => {
                  onAction('RESCHEDULE');
                }}
              >
                Reschedule
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => {
                  onAction('NO_SHOW');
                }}
              >
                Customer did not come
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                onSelect={() => {
                  onAction('CANCELLED');
                }}
              >
                Cancel visit
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      ) : null}
    </li>
  );
}
