'use client';

import { FlaskConical, Loader2 } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { workspaceHref } from '@/components/layout/navigation';
import { ConfirmationDialog } from '@/components/shared/confirmation-dialog';
import { Button } from '@/components/ui/button';
import { Can, useWorkspace } from '@/features/workspace/workspace-context';
import { ApiError } from '@/lib/api-client';
import { tenantKeys } from '@/lib/query';
import { useCloseSampleOrganization, useCreateSampleOrganization } from './api';

/**
 * "Try with sample data" (Phase 6.6): creates — or reopens — the user's own sample
 * organization and opens its dashboard. The sample is a separate workspace, so real
 * data is never mixed with it.
 */
export function useOpenSampleOrganization() {
  const create = useCreateSampleOrganization();
  const router = useRouter();
  const queryClient = useQueryClient();
  const open = () => {
    const pending = toast.loading('Preparing your sample project…');
    create.mutate(undefined, {
      onSuccess: (org) => {
        toast.success('Sample project ready', { id: pending });
        // Drop every cached tenant query before showing another organization.
        queryClient.removeQueries({ queryKey: tenantKeys.everything });
        router.push(workspaceHref(org.slug, '/dashboard'));
      },
      onError: (err) => {
        toast.error(
          err instanceof ApiError && err.status === 409
            ? 'Your sample project is still being prepared. Try again in a moment.'
            : 'We could not create the sample project. Please try again.',
          { id: pending },
        );
      },
    });
  };
  return { open, isPending: create.isPending };
}

export function TrySampleDataButton({ disabled = false }: { disabled?: boolean }) {
  const { open, isPending } = useOpenSampleOrganization();
  return (
    <Button size="lg" variant="ghost" disabled={disabled || isPending} onClick={open}>
      {isPending ? <Loader2 aria-hidden className="animate-spin" /> : <FlaskConical aria-hidden />}
      Try with sample data
    </Button>
  );
}

/** Shown on every page of a sample workspace: what it is, and how to close it. */
export function SampleBanner() {
  const { context } = useWorkspace();
  const close = useCloseSampleOrganization(context.organization.id);
  const router = useRouter();
  const [confirmOpen, setConfirmOpen] = useState(false);
  if (!context.organization.isSample) return null;

  return (
    <div
      role="note"
      className="mb-5 flex flex-wrap items-center gap-3 rounded-lg border border-info/40 bg-info-soft px-4 py-3 text-[13px]"
    >
      <FlaskConical aria-hidden className="size-4 shrink-0 text-info-text" />
      <p className="min-w-0 flex-1">
        <span className="font-medium text-info-text">Sample data.</span>{' '}
        <span className="text-muted-foreground">
          This workspace holds an invented project for exploring Buildora. Nothing here is real, and
          it is separate from your own organizations.
        </span>
      </p>
      <Can permission="org.settings.manage">
        <Button size="sm" variant="outline" onClick={() => setConfirmOpen(true)}>
          Close sample
        </Button>
      </Can>
      <ConfirmationDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Close the sample workspace?"
        description="It disappears from your workspaces and can no longer be opened. You can create a fresh sample at any time."
        confirmLabel="Close sample"
        onConfirm={async () => {
          await close.mutateAsync();
          toast.success('Sample workspace closed');
          router.replace('/select-organization');
        }}
      />
    </div>
  );
}
