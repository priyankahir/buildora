'use client';

import { CalendarDays, Mail } from 'lucide-react';
import type { MeDto } from '@buildora/shared';
import { PageHeader } from '@/components/shared/page-header';
import { ErrorState } from '@/components/shared/states';
import { StatusBadge } from '@/components/shared/status-badge';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { useMe } from '@/features/auth/api';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { ApiError } from '@/lib/api-client';
import { formatDate } from '@/lib/format';
import { ChangePasswordCard, SignedInDevices } from './account-security';
import { ProfileForm } from './profile-form';
import { SettingsGroup } from './settings-card';
import { TwoFactorCard } from './two-factor';

/** "Asha R. Mehta" → "AM"; one word → its first letter. */
export function initialsOf(fullName: string): string {
  const words = fullName.trim().split(/\s+/).filter(Boolean);
  const first = words[0]?.[0] ?? '';
  const last = words.length > 1 ? (words[words.length - 1]?.[0] ?? '') : '';
  return (first + last).toUpperCase() || '?';
}

/** Avatar, name, email, member-since and the roles held in the open workspace. */
function ProfileSummary({ me }: { me: MeDto }) {
  const { context } = useWorkspace();
  return (
    <section aria-label="Profile summary" className="min-w-0 rounded-lg border bg-card p-4 sm:p-5">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
        <Avatar aria-hidden className="size-16">
          <AvatarFallback className="bg-secondary text-xl font-semibold text-primary">
            {initialsOf(me.fullName)}
          </AvatarFallback>
        </Avatar>
        <div className="min-w-0 flex-1 space-y-1.5">
          <p className="text-lg font-semibold break-words">{me.fullName}</p>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground">
            <Mail aria-hidden className="size-4 shrink-0" />
            <span className="min-w-0 break-all">{me.email}</span>
            {me.emailVerified ? (
              <StatusBadge status="VERIFIED" tone="success" label="Verified" />
            ) : (
              <StatusBadge status="UNVERIFIED" tone="warning" label="Not verified" />
            )}
          </p>
          <p className="flex items-center gap-2 text-[13px] text-muted-foreground">
            <CalendarDays aria-hidden className="size-4 shrink-0" />
            Member since {formatDate(me.createdAt)}
          </p>
        </div>
      </div>
      <div className="mt-4 border-t pt-4">
        <p className="text-[13px] text-muted-foreground">
          Your roles in{' '}
          <span className="font-medium text-foreground">{context.organization.name}</span>
        </p>
        {context.roles.length > 0 ? (
          <ul aria-label="Your roles" className="mt-2 flex flex-wrap gap-1.5">
            {context.roles.map((role) => (
              <li key={role} className="max-w-full">
                <Badge variant="secondary" className="max-w-full">
                  <span className="truncate">{role}</span>
                </Badge>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-[13px] text-muted-foreground">No roles in this workspace.</p>
        )}
      </div>
    </section>
  );
}

function ProfileSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading your profile">
      <div className="flex items-center gap-4 rounded-lg border bg-card p-5">
        <Skeleton className="size-16 rounded-full" />
        <div className="flex-1 space-y-2">
          <Skeleton className="h-5 w-48 max-w-full" />
          <Skeleton className="h-4 w-64 max-w-full" />
        </div>
      </div>
      <Skeleton className="h-64 rounded-lg" />
    </div>
  );
}

/** The signed-in user's own page: profile details and account security. */
export function MyProfile() {
  const me = useMe();

  return (
    <div className="max-w-4xl min-w-0 space-y-6">
      <PageHeader
        title="My profile"
        description="Your personal details and how you sign in to Buildora."
      />

      {me.isPending ? (
        <ProfileSkeleton />
      ) : me.isError || !me.data ? (
        <div className="rounded-lg border bg-card">
          <ErrorState
            message="We could not load your profile. Please try again."
            requestId={me.error instanceof ApiError ? me.error.requestId : undefined}
            onRetry={() => void me.refetch()}
          />
        </div>
      ) : (
        <>
          <ProfileSummary me={me.data} />

          <SettingsGroup
            id="profile"
            title="Profile"
            description="How you appear to other people in your workspaces."
          >
            <ProfileForm key={me.data.id} me={me.data} />
          </SettingsGroup>

          <SettingsGroup
            id="security"
            title="Security"
            description="Your password, two-factor authentication and signed-in devices."
          >
            <ChangePasswordCard />
            <TwoFactorCard />
            <SignedInDevices />
          </SettingsGroup>
        </>
      )}
    </div>
  );
}
