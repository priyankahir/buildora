'use client';

import { ArrowLeft, SearchX, ShieldAlert } from 'lucide-react';
import Link from 'next/link';
import { workspaceHref } from '@/components/layout/navigation';
import { EmptyState, ErrorState } from '@/components/shared/states';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { ApiError } from '@/lib/api-client';
import { errorText } from './errors';

export function BackLink({ path, label }: { path: string; label: string }) {
  const { context } = useWorkspace();
  return (
    <Link
      href={workspaceHref(context.organization.slug, path)}
      className="inline-flex items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft aria-hidden className="size-4" /> {label}
    </Link>
  );
}

/** Loading / not found / no access / error screens for a finance record page. */
export function RecordState({
  query,
  noun,
  back,
}: {
  query: { isPending: boolean; isError: boolean; error: unknown; refetch: () => unknown };
  noun: string;
  back: { path: string; label: string };
}) {
  const { context } = useWorkspace();
  if (query.isPending) {
    return (
      <div className="space-y-6" aria-busy="true">
        <Skeleton className="h-8 w-56" />
        <div className="grid gap-6 lg:grid-cols-2">
          <Skeleton className="h-64" />
          <Skeleton className="h-64" />
        </div>
      </div>
    );
  }
  const status = query.error instanceof ApiError ? query.error.status : 0;
  if (status === 404 || status === 400 || status === 422) {
    return (
      <EmptyState
        icon={SearchX}
        title={`${noun} not found`}
        description="It does not exist, or you cannot see records of its project."
        action={
          <Button asChild variant="outline">
            <Link href={workspaceHref(context.organization.slug, back.path)}>{back.label}</Link>
          </Button>
        }
      />
    );
  }
  if (status === 403) {
    return (
      <EmptyState
        icon={ShieldAlert}
        title={`You cannot open this ${noun.toLowerCase()}`}
        description={errorText(query.error, 'You do not have permission to view it.')}
      />
    );
  }
  return (
    <div className="space-y-6">
      <BackLink path={back.path} label={back.label} />
      <ErrorState
        message={errorText(query.error, `Could not load the ${noun.toLowerCase()}.`)}
        requestId={query.error instanceof ApiError ? query.error.requestId : undefined}
        onRetry={() => void query.refetch()}
      />
    </div>
  );
}
