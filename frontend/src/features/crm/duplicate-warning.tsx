'use client';

import { AlertTriangle, ArrowUpRight } from 'lucide-react';
import Link from 'next/link';
import type {
  DuplicateCustomerMatchDto,
  DuplicateLeadMatchDto,
  DuplicateMatchesDto,
} from '@buildora/shared';
import { workspaceHref } from '@/components/layout/navigation';
import { Button } from '@/components/ui/button';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { LeadStatusBadge } from './badges';

function matchedOn(fields: ('phone' | 'email')[]): string {
  if (fields.length === 0) return '';
  return `Same ${fields.map((f) => (f === 'phone' ? 'phone number' : 'email')).join(' and ')}`;
}

function LeadMatch({ match, slug }: { match: DuplicateLeadMatchDto; slug: string }) {
  return (
    <li className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <Link
        href={workspaceHref(slug, `/crm/leads/${match.id}`)}
        target="_blank"
        className="inline-flex items-center gap-0.5 font-medium underline underline-offset-2"
      >
        {match.fullName}
        <ArrowUpRight aria-hidden className="size-3.5" />
        <span className="sr-only">(opens in a new tab)</span>
      </Link>
      <LeadStatusBadge status={match.status} />
      <span className="text-xs">
        {matchedOn(match.matchedOn)}
        {match.assignedTo ? ` · with ${match.assignedTo.name}` : ' · unassigned'}
      </span>
    </li>
  );
}

function CustomerMatch({
  match,
  slug,
  onUseCustomer,
}: {
  match: DuplicateCustomerMatchDto;
  slug: string;
  onUseCustomer: ((match: DuplicateCustomerMatchDto) => void) | undefined;
}) {
  return (
    <li className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <Link
        href={workspaceHref(slug, `/customers/${match.id}`)}
        target="_blank"
        className="inline-flex items-center gap-0.5 font-medium underline underline-offset-2"
      >
        <span className="font-mono text-xs">{match.customerCode}</span> {match.fullName}
        <ArrowUpRight aria-hidden className="size-3.5" />
        <span className="sr-only">(opens in a new tab)</span>
      </Link>
      <span className="text-xs">{matchedOn(match.matchedOn)}</span>
      {onUseCustomer ? (
        <Button
          type="button"
          size="xs"
          variant="outline"
          className="bg-card"
          onClick={() => {
            onUseCustomer(match);
          }}
        >
          Link this customer
        </Button>
      ) : null}
    </li>
  );
}

/**
 * Non-blocking "possible duplicate" notice for lead and customer forms. Leads the member
 * may not open are only counted (the API gives no details). Announced politely to
 * screen readers.
 */
export function DuplicateWarning({
  matches,
  show = 'all',
  onUseCustomer,
}: {
  matches: DuplicateMatchesDto | undefined;
  /** "customers" hides lead matches (used when converting a lead). */
  show?: 'all' | 'customers';
  onUseCustomer?: (match: DuplicateCustomerMatchDto) => void;
}) {
  const { context } = useWorkspace();
  const slug = context.organization.slug;
  const leads = show === 'all' ? (matches?.leads ?? []) : [];
  const hiddenLeads = show === 'all' ? (matches?.hiddenLeadCount ?? 0) : 0;
  const customers = matches?.customers ?? [];
  const total = leads.length + hiddenLeads + customers.length;

  return (
    <div role="status" aria-live="polite">
      {total > 0 ? (
        <div className="space-y-2 rounded-md border border-warning/40 bg-warning-soft px-3 py-2.5 text-[13px] text-warning-text">
          <p className="flex items-center gap-1.5 font-medium">
            <AlertTriangle aria-hidden className="size-4 shrink-0" />
            {show === 'all'
              ? 'This person may already be in Buildora. You can still save.'
              : 'A customer with these details already exists.'}
          </p>
          {leads.length > 0 || hiddenLeads > 0 ? (
            <div className="space-y-1">
              <p className="text-xs font-medium tracking-wide uppercase">
                Leads ({leads.length + hiddenLeads})
              </p>
              {leads.length > 0 ? (
                <ul className="space-y-1.5">
                  {leads.map((m) => (
                    <LeadMatch key={m.id} match={m} slug={slug} />
                  ))}
                </ul>
              ) : null}
              {hiddenLeads > 0 ? (
                <p className="text-xs">
                  {hiddenLeads === 1
                    ? '1 lead you cannot open has the same details.'
                    : `${hiddenLeads} leads you cannot open have the same details.`}{' '}
                  Ask your manager before working on this person.
                </p>
              ) : null}
            </div>
          ) : null}
          {customers.length > 0 ? (
            <div className="space-y-1">
              <p className="text-xs font-medium tracking-wide uppercase">
                Customers ({customers.length})
              </p>
              <ul className="space-y-1.5">
                {customers.map((m) => (
                  <CustomerMatch key={m.id} match={m} slug={slug} onUseCustomer={onUseCustomer} />
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
