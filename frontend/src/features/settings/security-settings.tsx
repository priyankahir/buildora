'use client';

import { Loader2, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { workspaceHref } from '@/components/layout/navigation';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { useMe } from '@/features/auth/api';
import { useUpdateSecuritySettings } from '@/features/organizations/api';
import { useCan, useWorkspace } from '@/features/workspace/workspace-context';
import { ApiError } from '@/lib/api-client';

/** Settings → Security: organization-wide sign-in rules. */
export function SecuritySettings() {
  const { context } = useWorkspace();
  const me = useMe();
  const canManage = useCan('org.settings.manage');
  const update = useUpdateSecuritySettings(context.organization.id);
  const saved = context.settings.requireMfa;
  const [requireMfa, setRequireMfa] = useState(saved);
  const myMfa = me.data?.mfaEnabled ?? false;
  const blockedForMe = requireMfa && !saved && !myMfa;

  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader
        title="Security"
        description="Sign-in rules that apply to everyone in this organization."
      />

      <section
        aria-labelledby="require-mfa-title"
        className="overflow-hidden rounded-lg border bg-card"
      >
        <div className="space-y-4 p-4 sm:p-6">
          <h2 id="require-mfa-title" className="text-base font-medium">
            Two-factor authentication
          </h2>
          <div className="flex items-start gap-3">
            <Checkbox
              id="require-mfa"
              checked={requireMfa}
              disabled={!canManage || update.isPending}
              onCheckedChange={(v) => setRequireMfa(v === true)}
              className="mt-0.5"
            />
            <div className="min-w-0 space-y-1">
              <label htmlFor="require-mfa" className="cursor-pointer leading-tight font-medium">
                Require two-factor authentication
              </label>
              <p className="text-[13px] text-muted-foreground">
                Every member must use an authenticator app to open this workspace. Members without
                it are asked to turn it on the next time they open the workspace.
              </p>
            </div>
          </div>

          {!myMfa && canManage ? (
            <p className="flex items-start gap-2 rounded-md bg-warning-soft px-3 py-2 text-[13px] text-warning-text">
              <ShieldCheck aria-hidden className="mt-0.5 size-4 shrink-0" />
              <span>
                Turn on two-factor for your own account first (
                <Link
                  href={workspaceHref(context.organization.slug, '/account')}
                  className="font-medium underline"
                >
                  Account &amp; security
                </Link>
                ), so you do not lock yourself out.
              </span>
            </p>
          ) : null}
        </div>

        {canManage ? (
          <div className="flex flex-col-reverse gap-2 border-t bg-muted/40 px-4 py-3 sm:flex-row sm:items-center sm:justify-end sm:px-6">
            {requireMfa !== saved ? (
              <span className="text-[13px] text-muted-foreground sm:mr-auto">Unsaved change</span>
            ) : null}
            <Button
              disabled={requireMfa === saved || update.isPending || blockedForMe}
              onClick={() =>
                update.mutate(
                  { requireMfa },
                  {
                    onSuccess: () =>
                      toast.success(
                        requireMfa
                          ? 'Two-factor authentication is now required'
                          : 'Two-factor authentication is now optional',
                      ),
                    onError: (e) => {
                      toast.error(
                        e instanceof ApiError
                          ? (e.details[0]?.message ?? e.message)
                          : 'Could not save.',
                      );
                      setRequireMfa(saved);
                    },
                  },
                )
              }
            >
              {update.isPending ? <Loader2 className="animate-spin" aria-hidden /> : null}
              Save
            </Button>
          </div>
        ) : (
          <p className="border-t bg-muted/40 px-4 py-3 text-[13px] text-muted-foreground sm:px-6">
            Only members who can manage settings can change this.
          </p>
        )}
      </section>
    </div>
  );
}
