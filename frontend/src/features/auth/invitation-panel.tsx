'use client';

import { Loader2, UsersRound } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { workspaceHref } from '@/components/layout/navigation';
import { EmptyState } from '@/components/shared/states';
import { Button } from '@/components/ui/button';
import { ApiError } from '@/lib/api-client';
import { useAcceptInvitation, useInvitationPreview, useMe } from './api';
import { AuthCard, FormMessage } from './auth-card';

export function InvitationPanel({ token }: { token: string }) {
  const preview = useInvitationPreview(token);
  const me = useMe();
  const accept = useAcceptInvitation();
  const router = useRouter();
  const here = `/invite/${token}`;

  if (preview.isPending || me.isPending) {
    return (
      <AuthCard title="Invitation">
        <div className="flex justify-center py-6" aria-busy="true">
          <Loader2 className="size-5 animate-spin text-muted-foreground" aria-label="Loading" />
        </div>
      </AuthCard>
    );
  }
  if (preview.isError) {
    return (
      <AuthCard title="Invitation">
        <FormMessage tone="error">
          This invitation is invalid, used or has expired. Ask for a new one.
        </FormMessage>
      </AuthCard>
    );
  }

  const invitation = preview.data;
  const signedInAs = me.data;
  const acceptError =
    accept.error instanceof ApiError
      ? accept.error.message
      : accept.error
        ? 'Please try again.'
        : null;

  return (
    <AuthCard title={`Join ${invitation.organizationName}`}>
      <EmptyState
        icon={UsersRound}
        className="py-2"
        title={`${invitation.invitedBy} invited you`}
        description={`This invitation is for ${invitation.email}.`}
      />
      <div className="mt-4 grid gap-3">
        {acceptError ? <FormMessage tone="error">{acceptError}</FormMessage> : null}
        {signedInAs ? (
          signedInAs.email.toLowerCase() === invitation.email.toLowerCase() ? (
            <Button
              size="lg"
              disabled={accept.isPending}
              onClick={() => {
                accept.mutate(token, {
                  onSuccess: (result) => {
                    router.replace(workspaceHref(result.slug, '/dashboard'));
                  },
                });
              }}
            >
              {accept.isPending ? <Loader2 className="animate-spin" aria-hidden /> : null}
              Accept and join
            </Button>
          ) : (
            <FormMessage tone="error">
              You are signed in as {signedInAs.email}. Sign out and sign in as {invitation.email} to
              accept.
            </FormMessage>
          )
        ) : (
          <>
            <Button asChild size="lg">
              <Link
                href={`/register?invite=${encodeURIComponent(token)}&email=${encodeURIComponent(invitation.email)}`}
              >
                Create an account
              </Link>
            </Button>
            <Button asChild variant="outline" size="lg">
              <Link href={`/login?next=${encodeURIComponent(here)}`}>
                I already have an account
              </Link>
            </Button>
          </>
        )}
      </div>
    </AuthCard>
  );
}
