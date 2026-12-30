'use client';

import { Building2, ChevronRight, LogOut, MailWarning, Plus } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { BuildoraMark } from '@/components/layout/brand';
import { workspaceHref } from '@/components/layout/navigation';
import { EmptyState, ErrorState } from '@/components/shared/states';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useLogout, useMe, useResendVerification } from '@/features/auth/api';
import { initials } from '@/lib/format';
import { useMyOrganizations } from './api';
import { CreateOrganizationDialog } from './create-organization-dialog';
import { TrySampleDataButton } from './sample-organization';

/** Workspace picker: every organization the user belongs to, plus "create". */
export function SelectOrganization() {
  const me = useMe();
  const orgs = useMyOrganizations(me.data !== null && me.data !== undefined);
  const logout = useLogout();
  const resend = useResendVerification();
  const router = useRouter();
  const [createOpen, setCreateOpen] = useState(false);

  useEffect(() => {
    if (me.data === null) router.replace('/login?next=/select-organization');
  }, [me.data, router]);
  if (me.data === null) return null;
  const verified = me.data?.emailVerified ?? true;

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col justify-center gap-6 px-4 py-10 sm:py-16">
      <div className="flex items-center justify-between gap-4">
        <span className="flex items-center gap-2 text-lg font-semibold tracking-tight">
          <BuildoraMark className="size-8" /> Buildora
        </span>
        <Button
          variant="ghost"
          onClick={() => {
            logout.mutate(undefined, {
              onSettled: () => router.replace('/login?notice=signed-out'),
            });
          }}
        >
          <LogOut aria-hidden /> Sign out
        </Button>
      </div>

      <div>
        <h1 className="text-xl leading-tight font-semibold">Choose a workspace</h1>
        <p className="mt-1.5 wrap-break-word text-muted-foreground">
          {me.data ? `Signed in as ${me.data.email}` : 'Loading your account…'}
        </p>
      </div>

      {!verified ? (
        <div
          role="status"
          className="flex items-start gap-3 rounded-lg border border-warning/40 bg-warning-soft p-4 text-[13px]"
        >
          <MailWarning aria-hidden className="mt-0.5 size-4 shrink-0 text-warning-text" />
          <div className="flex-1">
            <p className="font-medium text-warning-text">
              Verify your email to create an organization
            </p>
            <p className="mt-1.5 wrap-break-word text-muted-foreground">
              Check your inbox for the verification link.
            </p>
            <Button
              size="sm"
              variant="outline"
              className="mt-2"
              disabled={resend.isPending}
              onClick={() => {
                if (me.data) {
                  resend.mutate(me.data.email, {
                    onSuccess: () => toast.success('Verification email sent'),
                  });
                }
              }}
            >
              Resend email
            </Button>
          </div>
        </div>
      ) : null}

      <div className="overflow-hidden rounded-lg border bg-card">
        {orgs.isPending ? (
          <div className="space-y-3 p-4" aria-busy="true">
            <Skeleton className="h-10" />
            <Skeleton className="h-10" />
          </div>
        ) : orgs.isError ? (
          <ErrorState onRetry={() => void orgs.refetch()} />
        ) : orgs.data.length === 0 ? (
          <EmptyState
            icon={Building2}
            title="No workspaces yet"
            description="Create your company's workspace, or ask a colleague to invite you."
          />
        ) : (
          <ul className="divide-y">
            {orgs.data.map((org) => (
              <li key={org.id}>
                <Link
                  href={workspaceHref(org.slug, '/dashboard')}
                  className="flex min-h-14 items-center gap-3 px-4 py-3 transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
                >
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-secondary text-[13px] font-semibold text-primary">
                    {initials(org.name)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{org.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      /o/{org.slug}
                    </span>
                  </span>
                  <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>

      <Button size="lg" variant="outline" disabled={!verified} onClick={() => setCreateOpen(true)}>
        <Plus aria-hidden /> Create organization
      </Button>
      <TrySampleDataButton disabled={!verified} />
      <CreateOrganizationDialog open={createOpen} onOpenChange={setCreateOpen} />
    </main>
  );
}
