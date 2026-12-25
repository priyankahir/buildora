'use client';

import { Laptop, Loader2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { changePasswordSchema } from '@buildora/shared';
import { PageHeader } from '@/components/shared/page-header';
import { ErrorState } from '@/components/shared/states';
import { TextField } from '@/components/shared/form/form-fields';
import { applyServerFieldErrors, useYupForm } from '@/components/shared/form/use-yup-form';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import {
  useChangePassword,
  useRevokeOtherSessions,
  useRevokeSession,
  useSessions,
} from '@/features/auth/api';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { ApiError } from '@/lib/api-client';
import { formatDate } from '@/lib/format';
import { TwoFactorCard } from './two-factor';

/** A readable device name from the browser's user-agent string. */
function describeDevice(userAgent: string | null): string {
  if (!userAgent) return 'Unknown device';
  const browser = /Edg\//.test(userAgent)
    ? 'Edge'
    : /Chrome\//.test(userAgent)
      ? 'Chrome'
      : /Firefox\//.test(userAgent)
        ? 'Firefox'
        : /Safari\//.test(userAgent)
          ? 'Safari'
          : 'Browser';
  const os = /Windows/.test(userAgent)
    ? 'Windows'
    : /Android/.test(userAgent)
      ? 'Android'
      : /iPhone|iPad/.test(userAgent)
        ? 'iOS'
        : /Mac OS/.test(userAgent)
          ? 'macOS'
          : /Linux/.test(userAgent)
            ? 'Linux'
            : 'unknown OS';
  return `${browser} on ${os}`;
}

export function AccountSecurity() {
  const { user } = useWorkspace();
  const sessions = useSessions();
  const revoke = useRevokeSession();
  const revokeOthers = useRevokeOtherSessions();
  const change = useChangePassword();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useYupForm(changePasswordSchema, {
    defaultValues: { currentPassword: '', newPassword: '' },
  });

  return (
    <div className="max-w-3xl space-y-8">
      <PageHeader title="Account & security" description={`${user.fullName} · ${user.email}`} />

      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-medium">Signed-in devices</h2>
          <Button
            variant="outline"
            size="sm"
            disabled={revokeOthers.isPending || (sessions.data?.length ?? 0) < 2}
            onClick={() =>
              revokeOthers.mutate(undefined, {
                onSuccess: (r) =>
                  toast.success(
                    `Signed out ${r.revoked} other device${r.revoked === 1 ? '' : 's'}`,
                  ),
              })
            }
          >
            Sign out other devices
          </Button>
        </div>
        <div className="rounded-lg border bg-card">
          {sessions.isPending ? (
            <div className="space-y-2 p-4">
              <Skeleton className="h-10" />
              <Skeleton className="h-10" />
            </div>
          ) : sessions.isError ? (
            <ErrorState onRetry={() => void sessions.refetch()} />
          ) : (
            <ul className="divide-y">
              {sessions.data.map((s) => (
                <li key={s.id} className="flex items-center gap-3 px-4 py-3">
                  <Laptop aria-hidden className="size-5 text-muted-foreground" />
                  <div className="flex-1">
                    <p className="font-medium">
                      {describeDevice(s.userAgent)}
                      {s.current ? (
                        <span className="ml-2 text-xs font-normal text-success-text">
                          This device
                        </span>
                      ) : null}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Last active {formatDate(s.lastSeenAt, { withTime: true })}
                      {s.ip ? ` · ${s.ip}` : ''}
                    </p>
                  </div>
                  {s.current ? null : (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={revoke.isPending}
                      onClick={() =>
                        revoke.mutate(s.id, { onSuccess: () => toast.success('Device signed out') })
                      }
                    >
                      Sign out
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <TwoFactorCard />

      <section className="space-y-3">
        <h2 className="text-base font-medium">Change password</h2>
        <form
          noValidate
          className="grid max-w-sm gap-4 rounded-lg border bg-card p-5"
          onSubmit={form.handleSubmit(async (values) => {
            setFormError(null);
            try {
              await change.mutateAsync(values);
              toast.success('Password changed. Other devices were signed out.');
              form.reset();
            } catch (e) {
              if (e instanceof ApiError && e.details.length > 0)
                applyServerFieldErrors(form, e.details);
              else
                setFormError(e instanceof ApiError ? e.message : 'Could not change the password.');
            }
          })}
        >
          <TextField
            control={form.control}
            name="currentPassword"
            label="Current password"
            type="password"
            autoComplete="current-password"
            required
          />
          <TextField
            control={form.control}
            name="newPassword"
            label="New password"
            type="password"
            autoComplete="new-password"
            required
            hint="At least 10 characters."
          />
          {formError ? (
            <p role="alert" className="text-[13px] text-danger-text">
              {formError}
            </p>
          ) : null}
          <Button type="submit" disabled={form.formState.isSubmitting}>
            {form.formState.isSubmitting ? <Loader2 className="animate-spin" aria-hidden /> : null}
            Change password
          </Button>
        </form>
      </section>
    </div>
  );
}
