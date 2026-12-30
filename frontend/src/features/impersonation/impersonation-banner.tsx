'use client';

import { useQueryClient } from '@tanstack/react-query';
import { Eye, Loader2 } from 'lucide-react';
import { useEffect } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { orgKeys } from '@/features/organizations/api';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { formatTime } from '@/lib/format';
import { useStopImpersonation } from './api';

/**
 * Shown on every page while an owner views the workspace as another member: who, until when,
 * that nothing can be changed, and a way out. When the time is up the context is reloaded
 * (the server has ended the session by then) and the owner's own workspace comes back.
 */
export function ImpersonationBanner() {
  const { context } = useWorkspace();
  const session = context.impersonation;
  const orgId = context.organization.id;
  const stop = useStopImpersonation(orgId);
  const queryClient = useQueryClient();

  const expiresAt = session?.expiresAt;
  useEffect(() => {
    if (!expiresAt) return;
    const wait = Math.max(0, Date.parse(expiresAt) - Date.now()) + 1_000;
    const timer = window.setTimeout(() => {
      void queryClient.resetQueries({ queryKey: orgKeys.all(orgId) });
    }, wait);
    return () => window.clearTimeout(timer);
  }, [expiresAt, orgId, queryClient]);

  if (!session) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="mb-5 flex flex-wrap items-center gap-3 rounded-lg border border-danger/50 bg-danger-soft px-4 py-3 text-[13px]"
    >
      <Eye aria-hidden className="size-4 shrink-0 text-danger-text" />
      <p className="min-w-0 flex-1">
        <span className="font-medium text-danger-text">
          Viewing as {session.targetName} — read-only.
        </span>{' '}
        <span className="text-muted-foreground">
          You see what they see; changes are blocked. Ends at {formatTime(session.expiresAt)} at the
          latest. {session.targetName} has been told by email.
        </span>
      </p>
      <Button
        size="sm"
        variant="outline"
        disabled={stop.isPending}
        onClick={() => {
          stop.mutate(undefined, {
            onSuccess: () => toast.success(`Stopped viewing as ${session.targetName}`),
            onError: () => toast.error('Could not stop viewing. Please try again.'),
          });
        }}
      >
        {stop.isPending ? <Loader2 aria-hidden className="animate-spin" /> : null}
        Stop viewing
      </Button>
    </div>
  );
}
