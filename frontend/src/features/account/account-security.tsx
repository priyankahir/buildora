'use client';

import { Laptop, Loader2, Smartphone } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { changePasswordSchema } from '@buildora/shared';
import { StatusBadge } from '@/components/shared/status-badge';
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
import { ApiError } from '@/lib/api-client';
import { formatDate } from '@/lib/format';
import { SettingsCard } from './settings-card';

/** A readable device name from the browser's user-agent string. */
export function describeDevice(userAgent: string | null): string {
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

const isMobile = (userAgent: string | null) => !!userAgent && /Android|iPhone|iPad/.test(userAgent);

/** Security → Signed-in devices (sign out one, or all others). */
export function SignedInDevices() {
  const sessions = useSessions();
  const revoke = useRevokeSession();
  const revokeOthers = useRevokeOtherSessions();

  return (
    <SettingsCard
      title="Signed-in devices"
      description="Devices where your account is signed in. Sign out any you don’t recognise."
      bodyClassName="p-0 sm:p-0"
      actions={
        <Button
          variant="outline"
          size="sm"
          disabled={revokeOthers.isPending || (sessions.data?.length ?? 0) < 2}
          onClick={() =>
            revokeOthers.mutate(undefined, {
              onSuccess: (r) =>
                toast.success(`Signed out ${r.revoked} other device${r.revoked === 1 ? '' : 's'}`),
              onError: (e) =>
                toast.error(e instanceof ApiError ? e.message : 'Could not sign out devices.'),
            })
          }
        >
          {revokeOthers.isPending ? <Loader2 className="animate-spin" aria-hidden /> : null}
          Sign out other devices
        </Button>
      }
    >
      {sessions.isPending ? (
        <div className="space-y-2 p-4" aria-busy="true" aria-label="Loading devices">
          <Skeleton className="h-12" />
          <Skeleton className="h-12" />
        </div>
      ) : sessions.isError ? (
        <ErrorState onRetry={() => void sessions.refetch()} />
      ) : (
        <ul className="divide-y" aria-label="Signed-in devices">
          {sessions.data.map((s) => {
            const Icon = isMobile(s.userAgent) ? Smartphone : Laptop;
            return (
              <li
                key={s.id}
                className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 sm:px-5"
              >
                <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
                  <Icon aria-hidden className="size-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium">
                    <span className="break-words">{describeDevice(s.userAgent)}</span>
                    {s.current ? (
                      <StatusBadge status="CURRENT" tone="success" label="This device" />
                    ) : null}
                  </p>
                  <p className="text-xs break-all text-muted-foreground">
                    Last active {formatDate(s.lastSeenAt, { withTime: true })}
                    {s.ip ? ` · ${s.ip}` : ''}
                  </p>
                </div>
                {s.current ? null : (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="ml-auto"
                    disabled={revoke.isPending}
                    aria-label={`Sign out ${describeDevice(s.userAgent)}`}
                    onClick={() =>
                      revoke.mutate(s.id, {
                        onSuccess: () => toast.success('Device signed out'),
                        onError: (e) =>
                          toast.error(
                            e instanceof ApiError ? e.message : 'Could not sign out the device.',
                          ),
                      })
                    }
                  >
                    Sign out
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </SettingsCard>
  );
}

/** Security → Change password (other devices are signed out afterwards). */
export function ChangePasswordCard() {
  const change = useChangePassword();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useYupForm(changePasswordSchema, {
    defaultValues: { currentPassword: '', newPassword: '' },
  });

  return (
    <SettingsCard
      title="Change password"
      description="After changing it, your other devices are signed out."
    >
      <form
        noValidate
        className="grid max-w-md gap-4"
        onSubmit={form.handleSubmit(async (values) => {
          setFormError(null);
          try {
            await change.mutateAsync(values);
            toast.success('Password changed. Other devices were signed out.');
            form.reset();
          } catch (e) {
            if (e instanceof ApiError && e.details.length > 0) {
              const rest = applyServerFieldErrors(form, e.details);
              if (rest.length > 0) setFormError(rest.join(' '));
            } else {
              setFormError(e instanceof ApiError ? e.message : 'Could not change the password.');
            }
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
        <div>
          <Button type="submit" className="w-full sm:w-auto" disabled={form.formState.isSubmitting}>
            {form.formState.isSubmitting ? <Loader2 className="animate-spin" aria-hidden /> : null}
            Change password
          </Button>
        </div>
      </form>
    </SettingsCard>
  );
}
