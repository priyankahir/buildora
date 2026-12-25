'use client';

import { useQueryClient } from '@tanstack/react-query';
import { Building2, Loader2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, type ReactNode } from 'react';
import type { MyOrganizationDto } from '@buildora/shared';
import { AppShell } from '@/components/layout/app-shell';
import { workspaceHref } from '@/components/layout/navigation';
import { EmptyState, ErrorState } from '@/components/shared/states';
import { Button } from '@/components/ui/button';
import { useLogout, useMe } from '@/features/auth/api';
import {
  useMyOrganizations,
  useOrganizationContext,
  useRememberOrganization,
} from '@/features/organizations/api';
import type { WorkspaceValue } from './workspace-context';

function FullPage({ children }: { children: ReactNode }) {
  return <main className="flex min-h-screen items-center justify-center p-6">{children}</main>;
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
    queryClient.removeQueries({ queryKey: ['org'] });
    router.push(workspaceHref(org.slug, '/dashboard'));
  };

  return (
    <AppShell
      workspace={workspace}
      onOrganizationChange={switchOrganization}
      onSignOut={() => {
        logout.mutate(undefined, { onSettled: () => router.replace('/login?notice=signed-out') });
      }}
    >
      {children}
    </AppShell>
  );
}
