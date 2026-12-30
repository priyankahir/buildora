'use client';

import { Archive, ArrowLeft, Pencil, SearchX, ShieldAlert, Truck } from 'lucide-react';
import Link from 'next/link';
import { useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import type { VendorDetailDto } from '@buildora/shared';
import { workspaceHref } from '@/components/layout/navigation';
import { ConfirmationDialog } from '@/components/shared/confirmation-dialog';
import { DetailList } from '@/components/shared/details-drawer';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState, ErrorState } from '@/components/shared/states';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { mailtoHref } from '@/features/crm/format';
import { ArchivedBadge } from '@/features/customers/customer-badges';
import { DetailCard } from '@/features/customers/detail-card';
import { errorCode, errorText, isInvalidState } from '@/features/customers/errors';
import { useFocusReturn } from '@/features/customers/use-focus-return';
import { useCan, useWorkspace } from '@/features/workspace/workspace-context';
import { ApiError } from '@/lib/api-client';
import { formatDate } from '@/lib/format';
import { useArchiveVendor, useRefreshVendor, useVendor } from './api';
import { BankAccountsCard } from './bank-accounts-card';
import { VendorKindBadges } from './vendor-badges';
import { VendorFormDialog } from './vendor-form-dialog';

const none = <span className="font-normal text-muted-foreground">—</span>;

function BackLink({ slug }: { slug: string }) {
  return (
    <Link
      href={workspaceHref(slug, '/vendors')}
      className="inline-flex items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft aria-hidden className="size-4" /> All vendors
    </Link>
  );
}

function DetailsCard({ vendor, className }: { vendor: VendorDetailDto; className?: string }) {
  const { context } = useWorkspace();
  const v = vendor;
  const address = [v.addressLine, [v.city, v.state].filter(Boolean).join(', '), v.pincode]
    .filter(Boolean)
    .join('\n');
  const items: { label: string; value: ReactNode }[] = [
    { label: 'Registered name', value: v.legalName ?? none },
    { label: 'Supplies or trade', value: v.category ?? none },
    { label: 'GSTIN', value: v.gstin ? <span className="font-mono">{v.gstin}</span> : none },
    { label: 'PAN', value: v.pan ? <span className="font-mono">{v.pan}</span> : none },
    { label: 'Contact person', value: v.contactName ?? none },
    {
      label: 'Phone',
      value: v.phone ? (
        <a href={`tel:${v.phone.replace(/[^\d+]/g, '')}`} className="tabular hover:underline">
          {v.phone}
        </a>
      ) : (
        none
      ),
    },
    {
      label: 'Email',
      value: v.email ? (
        <a href={mailtoHref(v.email)} className="break-all hover:underline">
          {v.email}
        </a>
      ) : (
        none
      ),
    },
    {
      label: 'Address',
      value: address ? <span className="whitespace-pre-line">{address}</span> : none,
    },
    {
      label: 'Payment terms',
      value:
        v.paymentTermsDays === null
          ? none
          : v.paymentTermsDays === 0
            ? 'Immediate'
            : `${String(v.paymentTermsDays)} days`,
    },
    {
      label: 'Added',
      value: `${formatDate(v.createdAt, { timeZone: context.settings.timeZone })} by ${v.createdBy.name}`,
    },
  ];
  return (
    <DetailCard title="Details" className={className}>
      <DetailList items={items} />
      {v.notes ? (
        <div className="mt-5 space-y-1 border-t pt-4">
          <h3 className="text-[13px] font-semibold">Notes</h3>
          <p className="text-[13px] break-words whitespace-pre-wrap text-muted-foreground">
            {v.notes}
          </p>
        </div>
      ) : null}
    </DetailCard>
  );
}

/** A vendor: details and bank account. Archived vendors are read-only. */
export function VendorDetail({ vendorId }: { vendorId: string }) {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const slug = context.organization.slug;
  const canViewSuppliers = useCan('vendor.view');
  const canViewContractors = useCan('contractor.view');
  const canManageSuppliers = useCan('vendor.manage');
  const canManageContractors = useCan('contractor.manage');
  const canView = canViewSuppliers || canViewContractors;
  const vendor = useVendor(orgId, vendorId, canView);
  const archive = useArchiveVendor(orgId);
  const refresh = useRefreshVendor(orgId);
  const [editing, setEditing] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const editRef = useRef<HTMLButtonElement>(null);
  const archiveRef = useRef<HTMLButtonElement>(null);
  const bannerRef = useRef<HTMLDivElement>(null);
  useFocusReturn(editing, editRef);
  useFocusReturn(archiving, archiveRef, bannerRef);

  if (!canView) {
    return (
      <div className="space-y-6">
        <BackLink slug={slug} />
        <EmptyState
          icon={ShieldAlert}
          title="No access to vendors"
          description="Ask an administrator for the “View vendors” or “View contractors” permission."
        />
      </div>
    );
  }

  if (vendor.isPending) {
    return (
      <div className="space-y-6" aria-busy="true" aria-label="Loading vendor">
        <Skeleton className="h-4 w-28" />
        <Skeleton className="h-9 w-72" />
        <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <Skeleton className="h-80" />
          <Skeleton className="h-64" />
        </div>
      </div>
    );
  }

  if (vendor.isError) {
    const status = vendor.error instanceof ApiError ? vendor.error.status : 0;
    if (status === 404 || status === 400 || status === 422) {
      return (
        <EmptyState
          icon={SearchX}
          title="Vendor not found"
          description="It does not exist, you cannot see this kind of vendor, or it belongs to another organization."
          action={
            <Button asChild variant="outline">
              <Link href={workspaceHref(slug, '/vendors')}>Back to vendors</Link>
            </Button>
          }
        />
      );
    }
    return (
      <div className="space-y-6">
        <BackLink slug={slug} />
        <ErrorState
          message={errorText(vendor.error, 'Could not load the vendor.')}
          requestId={vendor.error instanceof ApiError ? vendor.error.requestId : undefined}
          onRetry={() => void vendor.refetch()}
        />
      </div>
    );
  }

  const v = vendor.data;
  const archived = v.archivedAt !== null;
  // Same rule as the API: the manage permission of every kind the vendor has.
  const canManage =
    (!v.isSupplier || canManageSuppliers) && (!v.isContractor || canManageContractors);
  const canEdit = canManage && !archived;

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <BackLink slug={slug} />
        <PageHeader
          title={v.name}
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
            <Truck aria-hidden className="size-3" />
            {v.vendorCode}
          </span>
          <VendorKindBadges vendor={v} />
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
            Archived on {formatDate(v.archivedAt, { timeZone: context.settings.timeZone })}. This
            vendor is read-only and can no longer be chosen for new purchases or work.
          </p>
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-start">
        <DetailsCard vendor={v} />
        <BankAccountsCard key={v.id} vendor={v} canManage={canManage} />
      </div>

      {canEdit ? (
        <VendorFormDialog
          open={editing}
          vendor={v}
          onClose={() => {
            setEditing(false);
          }}
        />
      ) : null}
      <ConfirmationDialog
        open={archiving}
        onOpenChange={setArchiving}
        tone="danger"
        title={`Archive ${v.name}?`}
        description="Archived vendors stay in your records and can still be viewed, but can no longer be changed or chosen for new purchases. A bank account change that is still waiting is withdrawn."
        confirmLabel="Archive vendor"
        onConfirm={async () => {
          try {
            await archive.mutateAsync(v.id);
            toast.success(`${v.name} archived`);
          } catch (e) {
            toast.error(errorText(e, 'Could not archive the vendor.'));
            if (isInvalidState(e) || errorCode(e) === 'NOT_FOUND') {
              await refresh(v.id);
              return;
            }
            throw e;
          }
        }}
      />
    </div>
  );
}
