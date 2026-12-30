'use client';

import { useQueryClient } from '@tanstack/react-query';
import { Building2, Loader2, ShieldAlert } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, type ReactNode } from 'react';
import type { MyOrganizationDto } from '@buildora/shared';
import { AppShell } from '@/components/layout/app-shell';
import { workspaceHref } from '@/components/layout/navigation';
import { EmptyState, ErrorState } from '@/components/shared/states';
import { Button } from '@/components/ui/button';
import { TwoFactorCard } from '@/features/account/two-factor';
import { useLogout, useMe } from '@/features/auth/api';
import {
  useMyOrganizations,
  useOrganizationContext,
  useRememberOrganization,
} from '@/features/organizations/api';
import {
  SampleBanner,
  useOpenSampleOrganization,
} from '@/features/organizations/sample-organization';
import { ImpersonationBanner } from '@/features/impersonation/impersonation-banner';
import { ApiError } from '@/lib/api-client';
import { tenantKeys } from '@/lib/query';
import type { WorkspaceValue } from './workspace-context';

function FullPage({ children }: { children: ReactNode }) {
  return (
    <main className="flex min-h-dvh items-center justify-center px-4 py-10 sm:px-6">
      {children}
    </main>
  );
}

/**
 * Loads everything a workspace needs (user, memberships, organization context) for
 * /o/[orgSlug]/*, then renders the app shell. The slug only SELECTS the workspace:
 * the context request is authorised by the API, which checks membership.
 */
export function WorkspaceGate({ slug, children }: { slug: string; children: ReactNode }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const me = useMe();
  const signedIn = me.data !== null && me.data !== undefined;
  const organizations = useMyOrganizations(signedIn);
  const current = organizations.data?.find((o) => o.slug.toLowerCase() === slug.toLowerCase());
  const context = useOrganizationContext(current?.id);
  const remember = useRememberOrganization();
  const logout = useLogout();
  const sample = useOpenSampleOrganization();

  useEffect(() => {
    if (me.data === null)
      router.replace(`/login?next=${encodeURIComponent(`/o/${slug}/dashboard`)}`);
  }, [me.data, router, slug]);

  const currentId = current?.id;
  const lastId = me.data?.lastOrganizationId;
  const rememberMutate = remember.mutate;
  useEffect(() => {
    if (currentId && lastId !== currentId) rememberMutate(currentId);
  }, [currentId, lastId, rememberMutate]);

  const workspace = useMemo<WorkspaceValue | null>(
    () =>
      me.data && organizations.data && context.data
        ? {
            context: context.data,
            organizations: organizations.data,
            user: { fullName: me.data.fullName, email: me.data.email },
          }
        : null,
    [me.data, organizations.data, context.data],
  );

  if (context.error instanceof ApiError && context.error.code === 'MFA_REQUIRED') {
    // The organization requires two-factor: let the user turn it on right here.
    return (
      <FullPage>
        <div className="w-full max-w-xl space-y-6">
          <div className="flex gap-3">
            <ShieldAlert aria-hidden className="mt-1 size-6 shrink-0 text-warning-text" />
            <div>
              <h1 className="text-xl font-semibold">Two-factor authentication required</h1>
              <p className="text-muted-foreground">
                {current?.name ?? 'This organization'} requires every member to use two-factor
                authentication. Turn it on below, then continue.
              </p>
            </div>
          </div>
          <TwoFactorCard />
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => void context.refetch()} disabled={context.isFetching}>
              Continue to workspace
            </Button>
            <Button variant="outline" asChild>
              <Link href="/select-organization">Choose another workspace</Link>
            </Button>
          </div>
        </div>
      </FullPage>
    );
  }

  if (me.isError || organizations.isError || context.isError) {
    return (
      <FullPage>
        <ErrorState
          message="We could not open this workspace."
          onRetry={() => {
            void queryClient.invalidateQueries();
          }}
        />
      </FullPage>
    );
  }
  if (organizations.data && !current) {
    return (
      <FullPage>
        <EmptyState
          icon={Building2}
          title="Workspace not found"
          description="It does not exist, or you are not a member of it."
          action={
            <Button asChild>
              <Link href="/select-organization">Choose a workspace</Link>
            </Button>
          }
        />
      </FullPage>
    );
  }
  if (!workspace) {
    return (
      <FullPage>
        <Loader2
          className="size-6 animate-spin text-muted-foreground"
          aria-label="Loading workspace"
        />
      </FullPage>
    );
  }

  const switchOrganization = (org: MyOrganizationDto) => {
    // Drop every cached tenant query before showing another organization.
    queryClient.removeQueries({ queryKey: tenantKeys.everything });
    router.push(workspaceHref(org.slug, '/dashboard'));
  };

  return (
    <AppShell
      workspace={workspace}
      onOrganizationChange={switchOrganization}
      onTrySample={sample.open}
      onSignOut={() => {
        logout.mutate(undefined, { onSettled: () => router.replace('/login?notice=signed-out') });
      }}
    >
      <ImpersonationBanner />
      <SampleBanner />
      {children}
    </AppShell>
  );
}
