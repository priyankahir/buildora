'use client';

import { CalendarCheck } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import type { FiscalYearDto } from '@buildora/shared';
import { ConfirmationDialog } from '@/components/shared/confirmation-dialog';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState, ErrorState, TableSkeleton } from '@/components/shared/states';
import { StatusBadge } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { formatDate } from '@/lib/format';
import { useCloseFiscalYear, useFiscalYears } from './api';
import { errorText, financeErrorText } from './errors';

const day = (d: string | null) => formatDate(d ? `${d}T00:00:00Z` : null, { timeZone: 'UTC' });

/** Finance → Fiscal years: closing a year stops any further posting into it. */
export function FiscalYears() {
  const { context, permissions } = useWorkspace();
  const canClose = permissions.has('finance.period.close');
  const canView = canClose || permissions.has('finance.journal.view');
  const years = useFiscalYears(context.organization.id, canView);
  const close = useCloseFiscalYear(context.organization.id);
  const [closing, setClosing] = useState<FiscalYearDto | null>(null);

  if (!canView) {
    return (
      <EmptyState
        icon={CalendarCheck}
        title="No access to fiscal years"
        description="Ask an administrator for the “View journal entries and ledgers” permission."
      />
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Fiscal years"
        description="Years are created automatically when something is posted. Close a year once its books are final: nothing can be posted into it afterwards."
      />
      {years.isPending ? (
        <TableSkeleton rows={3} columns={4} />
      ) : years.isError ? (
        <ErrorState
          message={errorText(years.error, 'Could not load fiscal years.')}
          onRetry={() => void years.refetch()}
        />
      ) : years.data.length === 0 ? (
        <EmptyState
          icon={CalendarCheck}
          title="No fiscal years yet"
          description="The first year appears when the first demand or payment is posted."
        />
      ) : (
        <ul className="divide-y rounded-lg border bg-card">
          {years.data.map((y) => (
            <li key={y.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <p className="font-medium">{y.label}</p>
                <p className="text-[13px] text-muted-foreground">
                  {day(y.startDate)} – {day(y.endDate)}
                  {y.closedBy
                    ? ` · closed by ${y.closedBy.name} on ${formatDate(y.closedAt, {
                        timeZone: context.settings.timeZone,
                      })}`
                    : ''}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {y.status === 'OPEN' ? (
                  <StatusBadge status="OPEN" label="Open" tone="success" />
                ) : (
                  <StatusBadge status="CLOSED" label="Closed" tone="neutral" />
                )}
                {y.status === 'OPEN' && canClose ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setClosing(y);
                    }}
                  >
                    Close year
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      <ConfirmationDialog
        open={closing !== null}
        onOpenChange={(next) => {
          if (!next) setClosing(null);
        }}
        title={`Close ${closing?.label ?? 'this year'}?`}
        description="Nothing can be posted into a closed year: demands, payments and journal entries dated in it are refused. This cannot be undone from the app."
        tone="danger"
        confirmText={closing?.label}
        confirmLabel="Close year"
        onConfirm={async () => {
          if (!closing) return;
          try {
            await close.mutateAsync(closing.id);
            toast.success(`${closing.label} closed`);
          } catch (e) {
            toast.error(financeErrorText(e, 'Could not close the year.'));
          }
        }}
      />
    </div>
  );
}
