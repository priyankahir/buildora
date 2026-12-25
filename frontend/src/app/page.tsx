import { getApiStatus, type ApiStatus } from '@/lib/server/api-health';

const STATUS_LABEL: Record<ApiStatus, { label: string; className: string }> = {
  ready: { label: 'API and database ready', className: 'bg-success/10 text-success' },
  degraded: { label: 'API running, database not ready', className: 'bg-warning/10 text-warning' },
  unreachable: { label: 'API not reachable', className: 'bg-danger/10 text-danger' },
};

/** Phase 1 placeholder: confirms the frontend, API and database are wired together. */
export default async function HomePage() {
  const status = STATUS_LABEL[await getApiStatus()];

  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-6 px-6">
      <div className="flex items-center gap-3">
        <span
          aria-hidden
          className="flex size-10 items-center justify-center rounded-lg bg-primary text-lg font-semibold text-white"
        >
          B
        </span>
        <div>
          <h1 className="text-xl font-semibold">Buildora</h1>
          <p className="text-ink-muted">One Platform. Every Project. Complete Control.</p>
        </div>
      </div>

      <section className="rounded-lg border border-line bg-surface p-5">
        <h2 className="mb-3 text-base font-medium">System status</h2>
        <p
          className={`inline-flex rounded-md px-2.5 py-1 text-[13px] font-medium ${status.className}`}
        >
          {status.label}
        </p>
        <p className="mt-3 text-[13px] text-ink-muted">
          Foundation phase. Workspace screens arrive with the design system and authentication.
        </p>
      </section>
    </main>
  );
}
