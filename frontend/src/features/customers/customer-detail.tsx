'use client';

import {
  Archive,
  ArrowLeft,
  Contact,
  Pencil,
  SearchX,
  ShieldAlert,
  UserRoundSearch,
} from 'lucide-react';
import Link from 'next/link';
import { useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import type { CustomerDetailDto } from '@buildora/shared';
import { workspaceHref } from '@/components/layout/navigation';
import { ConfirmationDialog } from '@/components/shared/confirmation-dialog';
import { DetailList } from '@/components/shared/details-drawer';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState, ErrorState } from '@/components/shared/states';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useCan, useWorkspace } from '@/features/workspace/workspace-context';
import { ApiError } from '@/lib/api-client';
import { CustomerBookingsCard } from '@/features/bookings/customer-bookings-card';
import { mailtoHref } from '@/features/crm/format';
import { formatDate } from '@/lib/format';
import { useArchiveCustomer, useCustomer, useRefreshCustomer } from './api';
import { ArchivedBadge, KycStatusBadge, LeadStatusBadge } from './customer-badges';
import { CustomerFormDialog } from './customer-form-dialog';
import { DetailCard } from './detail-card';
import { errorCode, errorText, isInvalidState } from './errors';
import { KycCard } from './kyc-card';
import { useFocusReturn } from './use-focus-return';

const none = <span className="font-normal text-muted-foreground">—</span>;

function BackLink({ slug }: { slug: string }) {
  return (
    <Link
      href={workspaceHref(slug, '/customers')}
      className="inline-flex items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft aria-hidden className="size-4" /> All customers
    </Link>
  );
}

function ProfileCard({ customer, className }: { customer: CustomerDetailDto; className?: string }) {
  const { context } = useWorkspace();
  const c = customer;
  const address = [c.addressLine, [c.city, c.state].filter(Boolean).join(', '), c.pincode]
    .filter(Boolean)
    .join('\n');
  const items: { label: string; value: ReactNode }[] = [
    {
      label: 'Phone',
      value: (
        <a href={`tel:${c.phone.replace(/[^\d+]/g, '')}`} className="tabular hover:underline">
          {c.phone}
        </a>
      ),
    },
    {
      label: 'Alternate phone',
      value: c.alternatePhone ? (
        <a
          href={`tel:${c.alternatePhone.replace(/[^\d+]/g, '')}`}
          className="tabular hover:underline"
        >
          {c.alternatePhone}
        </a>
      ) : (
        none
      ),
    },
    {
      label: 'Email',
      value: c.email ? (
        <a href={mailtoHref(c.email)} className="break-all hover:underline">
          {c.email}
        </a>
      ) : (
        none
      ),
    },
    // A calendar date, not an instant: format it in UTC so it never shifts by a day.
    {
      label: 'Date of birth',
      value: c.dateOfBirth ? formatDate(c.dateOfBirth, { timeZone: 'UTC' }) : none,
    },
    { label: 'Occupation', value: c.occupation ?? none },
    {
      label: 'Address',
      value: address ? <span className="whitespace-pre-line">{address}</span> : none,
    },
    {
      label: 'Added',
      value: `${formatDate(c.createdAt, { timeZone: context.settings.timeZone })} by ${c.createdBy.name}`,
    },
  ];
  return (
    <DetailCard title="Profile" className={className}>
      <DetailList items={items} />
      {c.notes ? (
        <div className="mt-5 space-y-1 border-t pt-4">
          <h3 className="text-[13px] font-semibold">Notes</h3>
          <p className="text-[13px] break-words whitespace-pre-wrap text-muted-foreground">
            {c.notes}
          </p>
        </div>
      ) : null}
    </DetailCard>
  );
}

function LeadsCard({ customer, className }: { customer: CustomerDetailDto; className?: string }) {
  const { context } = useWorkspace();
  const slug = context.organization.slug;
  return (
    <DetailCard
      title="Leads"
      description="Enquiries converted to this customer"
      className={className}
    >
      {customer.leads.length === 0 ? (
        <EmptyState
          icon={UserRoundSearch}
          title="No linked leads"
          description="A lead appears here when it is converted to this customer."
          className="py-6"
        />
      ) : (
        <ul className="-my-2 divide-y text-[13px]">
          {customer.leads.map((lead) => (
            <li key={lead.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <div className="min-w-0">
                {lead.canView ? (
                  <Link
                    href={workspaceHref(slug, `/crm/leads/${lead.id}`)}
                    className="font-medium text-primary hover:underline"
                  >
                    {lead.fullName}
                  </Link>
                ) : (
                  <span className="font-medium">{lead.fullName}</span>
                )}
                <p className="text-xs text-muted-foreground">
                  {lead.projectName ?? 'No project'}
                  {lead.canView ? '' : ' · You cannot open this lead'}
                </p>
              </div>
              <LeadStatusBadge status={lead.status} />
            </li>
          ))}
        </ul>
      )}
    </DetailCard>
  );
}

/** A customer: profile, KYC and linked leads. Archived customers are read-only. */
export function CustomerDetail({ customerId }: { customerId: string }) {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const slug = context.organization.slug;
  const canView = useCan('customer.view');
  const mayEdit = useCan('customer.edit');
  const customer = useCustomer(orgId, customerId, canView);
  const archive = useArchiveCustomer(orgId);
  const refresh = useRefreshCustomer(orgId);
  const [editing, setEditing] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const editRef = useRef<HTMLButtonElement>(null);
  const archiveRef = useRef<HTMLButtonElement>(null);
  const bannerRef = useRef<HTMLDivElement>(null);
  useFocusReturn(editing, editRef);
  // After archiving, the Archive button is gone: focus moves to the read-only banner.
  useFocusReturn(archiving, archiveRef, bannerRef);

  if (!canView) {
    return (
      <div className="space-y-6">
        <BackLink slug={slug} />
        <EmptyState
          icon={ShieldAlert}
          title="No access to customers"
          description="Ask an administrator for the “View customers” permission."
        />
      </div>
    );
  }

  if (customer.isPending) {
    return (
      <div className="space-y-6" aria-busy="true" aria-label="Loading customer">
        <Skeleton className="h-4 w-28" />
        <Skeleton className="h-9 w-72" />
        <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <Skeleton className="h-80" />
          <Skeleton className="h-64" />
        </div>
      </div>
    );
  }

  if (customer.isError) {
    const status = customer.error instanceof ApiError ? customer.error.status : 0;
    // 400 = the id in the address is not a valid id at all (typo, truncated link).
    if (status === 404 || status === 400) {
      return (
        <EmptyState
          icon={SearchX}
          title="Customer not found"
          description="It does not exist, or it belongs to another organization."
          action={
            <Button asChild variant="outline">
              <Link href={workspaceHref(slug, '/customers')}>Back to customers</Link>
            </Button>
          }
        />
      );
    }
    if (status === 403) {
      return (
        <EmptyState
          icon={ShieldAlert}
          title="You cannot open this customer"
          description={errorText(customer.error, 'You do not have permission to view customers.')}
          action={
            <Button asChild variant="outline">
              <Link href={workspaceHref(slug, '/dashboard')}>Go to the dashboard</Link>
            </Button>
          }
        />
      );
    }
    return (
      <div className="space-y-6">
        <BackLink slug={slug} />
        <ErrorState
          message={errorText(customer.error, 'Could not load the customer.')}
          requestId={customer.error instanceof ApiError ? customer.error.requestId : undefined}
          onRetry={() => void customer.refetch()}
        />
      </div>
    );
  }

  const c = customer.data;
  const archived = c.archivedAt !== null;
  const canEdit = mayEdit && !archived;

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <BackLink slug={slug} />
        <PageHeader
          title={c.fullName}
          actions={
            canEdit ? (
              <>
                <Button
                  ref={editRef}
                  variant="outline"
                  onClick={() => {
                    setEditing(true);
                  }}
                >
                  <Pencil aria-hidden /> Edit
                </Button>
                <Button
                  ref={archiveRef}
                  variant="ghost"
                  onClick={() => {
                    setArchiving(true);
                  }}
                >
                  <Archive aria-hidden /> Archive
                </Button>
              </>
            ) : null
          }
        />
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 font-mono text-xs">
            <Contact aria-hidden className="size-3" />
            {c.customerCode}
          </span>
          <KycStatusBadge status={c.kycStatus} />
          {archived ? <ArchivedBadge /> : null}
        </div>
      </div>

      {archived ? (
        <div
          ref={bannerRef}
          tabIndex={-1}
          role="note"
          className="flex items-start gap-2 rounded-md border bg-neutral-soft px-3 py-2.5 text-[13px] text-neutral-text focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <Archive aria-hidden className="mt-0.5 size-4 shrink-0" />
          <p>
            Archived on {formatDate(c.archivedAt, { timeZone: context.settings.timeZone })}. This
            customer is read-only: profile and KYC details can no longer be changed, and they cannot
            be linked when converting a lead.
          </p>
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-start">
        <ProfileCard customer={c} className="lg:col-start-1 lg:row-start-1" />
        <KycCard key={c.id} customer={c} className="lg:col-start-2 lg:row-span-2 lg:row-start-1" />
        <LeadsCard customer={c} className="lg:col-start-1 lg:row-start-2" />
        <CustomerBookingsCard customerId={c.id} className="lg:col-start-1 lg:row-start-3" />
      </div>

      {canEdit ? (
        <CustomerFormDialog
          open={editing}
          customer={c}
          onClose={() => {
            setEditing(false);
          }}
        />
      ) : null}
      <ConfirmationDialog
        open={archiving}
        onOpenChange={setArchiving}
        tone="danger"
        title={`Archive ${c.fullName}?`}
        description="Archived customers stay in your records and can still be viewed, but their profile and KYC can no longer be changed, and they cannot be linked when converting a lead."
        confirmLabel="Archive customer"
        onConfirm={async () => {
          try {
            await archive.mutateAsync(c.id);
            toast.success(`${c.fullName} archived`);
          } catch (e) {
            toast.error(errorText(e, 'Could not archive the customer.'));
            if (isInvalidState(e) || errorCode(e) === 'NOT_FOUND') {
              // Already archived (or gone) meanwhile: show the current state instead.
              await refresh(c.id);
              return;
            }
            throw e;
          }
        }}
      />
    </div>
  );
}
