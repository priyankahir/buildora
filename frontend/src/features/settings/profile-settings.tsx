'use client';

import { ImageOff, Loader2, ShieldAlert, Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import {
  organizationProfileSchema,
  type OrganizationProfileDto,
  type OrganizationProfileInput,
} from '@buildora/shared';
import { ConfirmationDialog } from '@/components/shared/confirmation-dialog';
import { TextareaField, TextField } from '@/components/shared/form/form-fields';
import { applyServerFieldErrors, useYupForm } from '@/components/shared/form/use-yup-form';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState, ErrorState } from '@/components/shared/states';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import {
  useDeleteDocument,
  useDocumentLink,
  useOrganizationProfile,
  useSaveOrganizationProfile,
} from '@/features/documents/api';
import { UploadButton } from '@/features/documents/attachment-list';
import { inlineUrl } from '@/features/documents/files';
import { useCan, useWorkspace } from '@/features/workspace/workspace-context';
import { ApiError } from '@/lib/api-client';

const message = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

/** The saved profile as form values (everything but the logo). */
export function profileToForm(p: OrganizationProfileDto): OrganizationProfileInput {
  return {
    addressLine: p.addressLine,
    city: p.city,
    state: p.state,
    pincode: p.pincode,
    phone: p.phone,
    email: p.email,
    website: p.website,
    reraNumber: p.reraNumber,
    bankAccountName: p.bankAccountName,
    bankName: p.bankName,
    bankAccountNumber: p.bankAccountNumber,
    bankIfsc: p.bankIfsc,
    bankBranch: p.bankBranch,
    letterFooter: p.letterFooter,
    version: p.version,
  };
}

/** Settings → Letterhead & bank details: what every generated PDF prints at the top and foot. */
export function ProfileSettings() {
  const { context } = useWorkspace();
  const canView = useCan('org.settings.view');
  const profile = useOrganizationProfile(context.organization.id, canView);

  const header = (
    <PageHeader
      title="Letterhead & bank details"
      description="Printed on receipts, demand letters, allotment letters and booking forms."
    />
  );
  if (!canView) {
    return (
      <div className="max-w-3xl space-y-6">
        {header}
        <EmptyState
          icon={ShieldAlert}
          title="You cannot open these settings"
          description="Ask an administrator for access to organization settings."
        />
      </div>
    );
  }
  return (
    <div className="max-w-3xl space-y-6">
      {header}
      {profile.isPending ? (
        <div className="space-y-4" aria-busy="true">
          <Skeleton className="h-32" />
          <Skeleton className="h-64" />
        </div>
      ) : profile.isError ? (
        <ErrorState
          message={message(profile.error, 'Could not load the letterhead.')}
          requestId={profile.error instanceof ApiError ? profile.error.requestId : undefined}
          onRetry={() => void profile.refetch()}
        />
      ) : (
        <>
          <LogoBlock profile={profile.data} />
          <ProfileForm profile={profile.data} onStale={() => void profile.refetch()} />
        </>
      )}
    </div>
  );
}

function Section({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <fieldset aria-labelledby={id} className="min-w-0 space-y-4">
      <div className="space-y-0.5">
        <h2 id={id} className="text-base font-medium">
          {title}
        </h2>
        {description ? <p className="text-[13px] text-muted-foreground">{description}</p> : null}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">{children}</div>
    </fieldset>
  );
}

function ProfileForm({
  profile,
  onStale,
}: {
  profile: OrganizationProfileDto;
  onStale: () => void;
}) {
  const { context } = useWorkspace();
  const canManage = useCan('org.settings.manage');
  const save = useSaveOrganizationProfile(context.organization.id);
  // `values` follows the server copy: after a save or a reload the form shows it.
  const form = useYupForm(organizationProfileSchema, { values: profileToForm(profile) });
  const [formError, setFormError] = useState<string | null>(null);
  const readOnly = !canManage;
  const field = { control: form.control, disabled: readOnly };

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      await save.mutateAsync(values);
      toast.success('Letterhead saved');
    } catch (e) {
      if (e instanceof ApiError && e.code === 'VALIDATION_FAILED' && e.details.length > 0) {
        const rest = applyServerFieldErrors(form, e.details);
        if (rest.length > 0) setFormError(rest.join(' '));
        return;
      }
      if (e instanceof ApiError && e.code === 'VERSION_CONFLICT') {
        setFormError(
          'Someone else saved these details while you were editing. The latest version is now shown; make your changes again and save.',
        );
        onStale();
        return;
      }
      setFormError(message(e, 'Could not save the letterhead.'));
    }
  });

  return (
    <form
      onSubmit={onSubmit}
      noValidate
      aria-label="Letterhead and bank details"
      className="overflow-hidden rounded-lg border bg-card"
    >
      <div className="space-y-8 p-4 sm:p-6">
        <Section id="profile-address" title="Address & contact">
          <TextField {...field} name="addressLine" label="Address" className="sm:col-span-2" />
          <TextField {...field} name="city" label="City" />
          <TextField {...field} name="state" label="State" />
          <TextField {...field} name="pincode" label="PIN code" inputMode="numeric" />
          <TextField {...field} name="phone" label="Phone" type="tel" />
          <TextField {...field} name="email" label="Email" type="email" />
          <TextField {...field} name="website" label="Website" />
        </Section>

        <Section
          id="profile-rera"
          title="Registration (RERA)"
          description="Shown on letters. Separate several registrations with commas."
        >
          <TextField
            {...field}
            name="reraNumber"
            label="RERA registration"
            className="sm:col-span-2"
          />
        </Section>

        <Section
          id="profile-bank"
          title="Bank details for demand letters"
          description="Customers are asked to pay into this account."
        >
          <TextField {...field} name="bankAccountName" label="Account name" />
          <TextField {...field} name="bankName" label="Bank" />
          <TextField
            {...field}
            name="bankAccountNumber"
            label="Account number"
            inputMode="numeric"
          />
          <TextField {...field} name="bankIfsc" label="IFSC" placeholder="HDFC0001234" />
          <TextField {...field} name="bankBranch" label="Branch" className="sm:col-span-2" />
        </Section>

        <Section
          id="profile-footer"
          title="Letter footer"
          description="Printed at the foot of demand and allotment letters (terms, notes)."
        >
          <TextareaField
            {...field}
            name="letterFooter"
            label="Footer text"
            rows={4}
            className="sm:col-span-2"
          />
        </Section>
      </div>

      {canManage ? (
        <div className="space-y-3 border-t bg-muted/40 px-4 py-3 sm:px-6">
          {formError ? (
            <p
              role="alert"
              className="rounded-md bg-danger-soft px-3 py-2 text-[13px] text-danger-text"
            >
              {formError}
            </p>
          ) : null}
          <div className="flex justify-end">
            <Button type="submit" disabled={form.formState.isSubmitting}>
              {form.formState.isSubmitting ? (
                <Loader2 className="animate-spin" aria-hidden />
              ) : null}
              Save
            </Button>
          </div>
        </div>
      ) : (
        <p className="border-t bg-muted/40 px-4 py-3 text-[13px] text-muted-foreground sm:px-6">
          Only members who can manage settings can change these details.
        </p>
      )}
    </form>
  );
}

function LogoBlock({ profile }: { profile: OrganizationProfileDto }) {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const canManage = useCan('org.settings.manage');
  const logo = profile.logo;
  const link = useDocumentLink(orgId, logo?.id ?? null);
  const remove = useDeleteDocument(orgId);
  const [problem, setProblem] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  return (
    <section aria-labelledby="logo-title" className="rounded-lg border bg-card">
      <div className="space-y-4 p-4 sm:p-6">
        <div className="space-y-0.5">
          <h2 id="logo-title" className="text-base font-medium">
            Logo
          </h2>
          <p className="text-[13px] text-muted-foreground">
            Printed at the top of every PDF. PNG or JPG up to 2 MB; a wide logo on a white or
            transparent background prints best.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex h-20 w-48 items-center justify-center overflow-hidden rounded-md border bg-background p-2">
            {!logo ? (
              <span className="flex flex-col items-center gap-1 text-xs text-muted-foreground">
                <ImageOff aria-hidden className="size-5" />
                No logo
              </span>
            ) : link.data ? (
              // A short-lived signed link to a private file: next/image would route it through
              // the image optimizer, which cannot (and must not) fetch it.
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={inlineUrl(link.data.url)}
                alt={`${context.organization.name} logo`}
                className="max-h-full max-w-full object-contain"
              />
            ) : link.isError ? (
              <span className="text-xs text-danger-text">Preview not available</span>
            ) : (
              <Skeleton className="size-full" />
            )}
          </div>
          {canManage ? (
            <div className="flex flex-wrap items-center gap-2">
              {logo ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="text-danger-text"
                  onClick={() => {
                    setProblem(null);
                    setConfirming(true);
                  }}
                >
                  <Trash2 aria-hidden />
                  Remove logo
                </Button>
              ) : (
                <UploadButton
                  category="ORGANIZATION_LOGO"
                  entityId={null}
                  label="Upload logo"
                  onError={setProblem}
                />
              )}
            </div>
          ) : null}
        </div>
        {canManage && logo ? (
          <p className="text-xs text-muted-foreground">
            To change the logo, remove the current one and upload the new file.
          </p>
        ) : null}
        {problem ? (
          <p
            role="alert"
            className="rounded-md bg-danger-soft px-3 py-2 text-[13px] text-danger-text"
          >
            {problem}
          </p>
        ) : null}
      </div>

      <ConfirmationDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Remove the logo?"
        description="New PDFs are printed without a logo until you upload another one."
        confirmLabel="Remove logo"
        tone="danger"
        onConfirm={async () => {
          if (!logo) return;
          try {
            await remove.mutateAsync(logo.id);
            toast.success('Logo removed');
          } catch (e) {
            toast.error(message(e, 'Could not remove the logo.'));
            throw e;
          }
        }}
      />
    </section>
  );
}
