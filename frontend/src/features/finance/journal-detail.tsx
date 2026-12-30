'use client';

import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { FINANCE_LABELS, journalReverseSchema, type JournalEntryDto } from '@buildora/shared';
import { workspaceHref } from '@/components/layout/navigation';
import { ConfirmationDialog } from '@/components/shared/confirmation-dialog';
import { DetailList } from '@/components/shared/details-drawer';
import { FormDialog } from '@/components/shared/form/form-dialog';
import { TextareaField, TextField } from '@/components/shared/form/form-fields';
import { applyServerFieldErrors, useYupForm } from '@/components/shared/form/use-yup-form';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { DetailCard } from '@/features/customers/detail-card';
import { useCan, useWorkspace } from '@/features/workspace/workspace-context';
import { ApiError } from '@/lib/api-client';
import { formatDate, formatMoney } from '@/lib/format';
import { useJournal, useJournalAction } from './api';
import { JournalStatusBadge } from './badges';
import { financeErrorText, needsRefresh } from './errors';
import { JournalFormDialog } from './journal-form-dialog';
import { todayIn } from './money';
import { BackLink, RecordState } from './record-state';

const day = (d: string | null) => formatDate(d ? `${d}T00:00:00Z` : null, { timeZone: 'UTC' });
const BACK = { path: '/finance/journals', label: 'Journal' };

/** One journal entry: lines, origin, and edit / post / reverse. */
export function JournalDetail({ journalId }: { journalId: string }) {
  const { context } = useWorkspace();
  const journal = useJournal(context.organization.id, journalId);
  if (!journal.data) return <RecordState query={journal} noun="Journal entry" back={BACK} />;
  return <Loaded entry={journal.data} onStale={() => void journal.refetch()} />;
}

function ReverseDialog({
  entry,
  open,
  onClose,
  onStale,
}: {
  entry: JournalEntryDto;
  open: boolean;
  onClose: () => void;
  onStale: () => void;
}) {
  const { context } = useWorkspace();
  const action = useJournalAction(context.organization.id);
  const [formError, setFormError] = useState<string | null>(null);
  const form = useYupForm(journalReverseSchema, {
    values: { entryDate: todayIn(context.settings.timeZone), reason: '', version: entry.version },
  });
  const close = () => {
    onClose();
    setFormError(null);
    form.reset();
  };
  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title={`Reverse ${entry.entryNumber ?? 'this entry'}?`}
      description="A new entry with the debits and credits swapped is posted. The original stays in the books, marked as reversed."
      submitLabel="Reverse entry"
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit(async (values) => {
        setFormError(null);
        try {
          await action.mutateAsync({ journalId: entry.id, kind: 'reverse', input: values });
          toast.success('Entry reversed');
          close();
        } catch (e) {
          if (e instanceof ApiError && e.code === 'VALIDATION_FAILED' && e.details.length > 0) {
            const rest = applyServerFieldErrors(form, e.details);
            if (rest.length > 0) setFormError(rest.join(' '));
            return;
          }
          setFormError(financeErrorText(e, 'Could not reverse the entry.'));
          if (needsRefresh(e)) onStale();
        }
      })}
    >
      <TextField
        control={form.control}
        name="entryDate"
        label="Reversal date"
        placeholder="YYYY-MM-DD"
        hint="Format YYYY-MM-DD"
      />
      <TextareaField control={form.control} name="reason" label="Reason" required />
    </FormDialog>
  );
}

function Loaded({ entry: e, onStale }: { entry: JournalEntryDto; onStale: () => void }) {
  const { context } = useWorkspace();
  const slug = context.organization.slug;
  const action = useJournalAction(context.organization.id);
  const canCreate = useCan('finance.journal.create');
  const canPost = useCan('finance.journal.post');
  const canReverse = useCan('finance.journal.reverse');
  const [open, setOpen] = useState<'edit' | 'post' | 'reverse' | null>(null);
  const isDraft = e.status === 'DRAFT';
  const close = () => {
    setOpen(null);
  };

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <BackLink path={BACK.path} label={BACK.label} />
        <PageHeader
          title={e.entryNumber ? `Journal entry ${e.entryNumber}` : 'Draft journal entry'}
          description={e.narration}
          actions={
            <>
              {isDraft && canCreate && e.sourceType === 'MANUAL' ? (
                <Button
                  variant="outline"
                  onClick={() => {
                    setOpen('edit');
                  }}
                >
                  Edit draft
                </Button>
              ) : null}
              {isDraft && canPost ? (
                <Button
                  onClick={() => {
                    setOpen('post');
                  }}
                >
                  Post to books
                </Button>
              ) : null}
              {e.status === 'POSTED' && canReverse ? (
                <Button
                  variant="ghost"
                  className="text-danger-text"
                  onClick={() => {
                    setOpen('reverse');
                  }}
                >
                  Reverse
                </Button>
              ) : null}
            </>
          }
        />
        <div className="flex flex-wrap items-center gap-2">
          <JournalStatusBadge status={e.status} />
          <span className="text-[13px] font-semibold tabular-nums">
            {formatMoney(e.totalDebit)}
          </span>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-start">
        <DetailCard title="Lines">
          <div className="-mx-4 overflow-x-auto sm:-mx-5">
            <table className="w-full text-[13px]">
              <caption className="sr-only">Journal lines</caption>
              <thead className="text-left text-xs text-muted-foreground">
                <tr className="border-b">
                  <th scope="col" className="px-4 py-2 font-medium sm:px-5">
                    Account
                  </th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">
                    Debit
                  </th>
                  <th scope="col" className="px-4 py-2 text-right font-medium sm:px-5">
                    Credit
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {e.lines.map((l) => (
                  <tr key={l.id}>
                    <td className="px-4 py-2 sm:px-5">
                      <span className="font-mono text-xs text-muted-foreground">
                        {l.account.code}
                      </span>{' '}
                      {l.account.name}
                      {l.description || l.booking || l.customer ? (
                        <span className="block text-xs text-muted-foreground">
                          {[
                            l.description,
                            l.booking?.bookingNumber,
                            l.customer ? `${l.customer.customerCode} ${l.customer.fullName}` : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-2 py-2 text-right tabular-nums">
                      {l.debit === '0.00' ? '' : formatMoney(l.debit)}
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums sm:px-5">
                      {l.credit === '0.00' ? '' : formatMoney(l.credit)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t font-medium">
                <tr>
                  <th scope="row" className="px-4 py-2 text-left sm:px-5">
                    Total
                  </th>
                  <td className="px-2 py-2 text-right tabular-nums">{formatMoney(e.totalDebit)}</td>
                  <td className="px-4 py-2 text-right tabular-nums sm:px-5">
                    {formatMoney(e.totalCredit)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </DetailCard>
        <DetailCard title="Details">
          <DetailList
            items={[
              { label: 'Date', value: day(e.entryDate) },
              { label: 'Origin', value: FINANCE_LABELS.journalSource[e.sourceType] },
              { label: 'Created by', value: e.createdBy.name },
              ...(e.postedBy
                ? [
                    {
                      label: 'Posted by',
                      value: `${e.postedBy.name} · ${formatDate(e.postedAt, {
                        timeZone: context.settings.timeZone,
                        withTime: true,
                      })}`,
                    },
                  ]
                : []),
              ...(e.reversalOf
                ? [
                    {
                      label: 'Reverses',
                      value: (
                        <Link
                          href={workspaceHref(slug, `/finance/journals/${e.reversalOf.id}`)}
                          className="font-mono text-xs hover:text-primary hover:underline"
                        >
                          {e.reversalOf.entryNumber ?? 'entry'}
                        </Link>
                      ),
                    },
                  ]
                : []),
              ...(e.reversedBy
                ? [
                    {
                      label: 'Reversed by',
                      value: (
                        <Link
                          href={workspaceHref(slug, `/finance/journals/${e.reversedBy.id}`)}
                          className="font-mono text-xs hover:text-primary hover:underline"
                        >
                          {e.reversedBy.entryNumber ?? 'entry'}
                        </Link>
                      ),
                    },
                  ]
                : []),
            ]}
          />
        </DetailCard>
      </div>

      {isDraft && canCreate ? (
        <JournalFormDialog
          key={`${e.id}-${String(e.version)}`}
          entry={e}
          open={open === 'edit'}
          onClose={close}
        />
      ) : null}
      <ConfirmationDialog
        open={open === 'post'}
        onOpenChange={(next) => {
          if (!next) close();
        }}
        title="Post this entry to the books?"
        description={`It gets an entry number and can no longer be edited, only reversed. Total ${formatMoney(e.totalDebit)}.`}
        confirmLabel="Post entry"
        onConfirm={async () => {
          try {
            await action.mutateAsync({
              journalId: e.id,
              kind: 'post',
              input: { version: e.version },
            });
            toast.success('Entry posted');
            close();
          } catch (err) {
            toast.error(financeErrorText(err, 'Could not post the entry.'));
            if (needsRefresh(err)) onStale();
          }
        }}
      />
      <ReverseDialog entry={e} open={open === 'reverse'} onClose={close} onStale={onStale} />
    </div>
  );
}
