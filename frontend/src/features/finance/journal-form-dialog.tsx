'use client';

import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useFieldArray, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import {
  MAX_JOURNAL_LINES,
  journalDraftSchema,
  type JournalDraftInput,
  type JournalEntryDto,
} from '@buildora/shared';
import { FormDialog } from '@/components/shared/form/form-dialog';
import { SelectField, TextareaField, TextField } from '@/components/shared/form/form-fields';
import { applyServerFieldErrors, useYupForm } from '@/components/shared/form/use-yup-form';
import { Button } from '@/components/ui/button';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { ApiError } from '@/lib/api-client';
import { formatMoney } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useAccounts, useSaveJournal } from './api';
import { financeErrorText } from './errors';
import { paiseToAmount, parseAmount, todayIn } from './money';

const emptyLine = () => ({
  accountId: '',
  debit: '',
  credit: '',
  description: null,
  projectId: null,
  customerId: null,
  bookingId: null,
});

function formValues(entry: JournalEntryDto | null, today: string): JournalDraftInput {
  if (!entry) {
    return { entryDate: today, narration: '', lines: [emptyLine(), emptyLine()] };
  }
  return {
    entryDate: entry.entryDate,
    narration: entry.narration,
    lines: entry.lines.map((l) => ({
      accountId: l.account.id,
      debit: l.debit === '0.00' ? '' : l.debit,
      credit: l.credit === '0.00' ? '' : l.credit,
      description: l.description,
      projectId: l.project?.id ?? null,
      customerId: l.customer?.id ?? null,
      bookingId: l.booking?.id ?? null,
    })),
  };
}

/** Running totals of the typed lines (invalid amounts count as 0), exact in paise. */
export function journalTotals(lines: { debit?: string | null; credit?: string | null }[]) {
  const debit = lines.reduce((s, l) => s + (parseAmount(l.debit) ?? 0), 0);
  const credit = lines.reduce((s, l) => s + (parseAmount(l.credit) ?? 0), 0);
  return { debit, credit, balanced: debit === credit && debit > 0 };
}

/**
 * A manual journal draft (nothing is posted here): at least two lines, each a debit OR
 * a credit, debits equal to credits. Posting is a separate, audited step.
 */
export function JournalFormDialog({
  entry,
  open,
  onClose,
  onSaved,
}: {
  entry: JournalEntryDto | null;
  open: boolean;
  onClose: () => void;
  onSaved?: (entry: JournalEntryDto) => void;
}) {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const save = useSaveJournal(orgId);
  const accounts = useAccounts(orgId, open);
  const [formError, setFormError] = useState<string | null>(null);
  const form = useYupForm(journalDraftSchema, {
    values: formValues(entry, todayIn(context.settings.timeZone)),
  });
  const lines = useFieldArray({ control: form.control, name: 'lines' });
  const watched = useWatch({ control: form.control, name: 'lines' }) ?? [];
  const totals = journalTotals(watched);
  const accountOptions = (accounts.data ?? [])
    .filter((a) => a.isActive || watched.some((l) => l.accountId === a.id))
    .map((a) => ({ value: a.id, label: `${a.code} · ${a.name}` }));
  const linesError =
    form.formState.errors.lines?.root?.message ?? form.formState.errors.lines?.message;

  const close = () => {
    onClose();
    setFormError(null);
    form.reset();
  };

  return (
    <FormDialog
      open={open}
      size="lg"
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title={entry ? 'Edit journal draft' : 'New journal entry'}
      description="Saved as a draft. Posting it to the books is a separate step; posted entries can only be reversed, never edited."
      submitLabel={entry ? 'Save draft' : 'Create draft'}
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit(async (values) => {
        setFormError(null);
        const input = {
          ...values,
          lines: values.lines.map((l) => ({
            ...l,
            debit: l.debit ? l.debit : '0',
            credit: l.credit ? l.credit : '0',
          })),
        };
        try {
          const saved = entry
            ? await save.mutateAsync({
                journalId: entry.id,
                input: { ...input, version: entry.version },
              })
            : await save.mutateAsync({ journalId: null, input });
          toast.success(entry ? 'Draft saved' : 'Draft created');
          onSaved?.(saved);
          close();
        } catch (e) {
          if (e instanceof ApiError && e.code === 'VALIDATION_FAILED' && e.details.length > 0) {
            const rest = applyServerFieldErrors(form, e.details);
            if (rest.length > 0) setFormError(rest.join(' '));
            return;
          }
          setFormError(financeErrorText(e, 'Could not save the journal entry.'));
        }
      })}
    >
      <div className="grid gap-4 sm:grid-cols-[10rem_minmax(0,1fr)]">
        <TextField
          control={form.control}
          name="entryDate"
          label="Date"
          placeholder="YYYY-MM-DD"
          required
        />
        <TextareaField
          control={form.control}
          name="narration"
          label="Narration"
          rows={1}
          required
        />
      </div>

      <fieldset className="grid gap-3">
        <legend className="mb-2 text-[13px] font-medium">Lines</legend>
        {lines.fields.map((f, i) => (
          <div
            key={f.id}
            className="grid items-start gap-2 rounded-md border p-3 sm:grid-cols-[minmax(0,2fr)_7rem_7rem_auto]"
          >
            <SelectField
              control={form.control}
              name={`lines.${i}.accountId`}
              label={`Account (line ${String(i + 1)})`}
              options={accountOptions}
              placeholder={accounts.isPending ? 'Loading…' : 'Choose an account'}
              required
            />
            <TextField
              control={form.control}
              name={`lines.${i}.debit`}
              label="Debit"
              inputMode="decimal"
            />
            <TextField
              control={form.control}
              name={`lines.${i}.credit`}
              label="Credit"
              inputMode="decimal"
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="sm:mt-6"
              aria-label={`Remove line ${String(i + 1)}`}
              disabled={lines.fields.length <= 2}
              onClick={() => {
                lines.remove(i);
              }}
            >
              <Trash2 aria-hidden />
            </Button>
            <TextField
              control={form.control}
              name={`lines.${i}.description`}
              label="Line note"
              className="sm:col-span-3"
            />
          </div>
        ))}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={lines.fields.length >= MAX_JOURNAL_LINES}
            onClick={() => {
              lines.append(emptyLine());
            }}
          >
            <Plus aria-hidden /> Add line
          </Button>
          <p
            role="status"
            className={cn(
              'rounded-md px-2.5 py-1 text-[13px] font-medium tabular-nums',
              totals.balanced
                ? 'bg-success-soft text-success-text'
                : 'bg-warning-soft text-warning-text',
            )}
          >
            Debit {formatMoney(paiseToAmount(totals.debit))} · Credit{' '}
            {formatMoney(paiseToAmount(totals.credit))}
            {totals.balanced
              ? ' · balanced'
              : ` · difference ${formatMoney(paiseToAmount(Math.abs(totals.debit - totals.credit)))}`}
          </p>
        </div>
        {linesError ? <p className="text-xs text-danger-text">{linesError}</p> : null}
      </fieldset>
    </FormDialog>
  );
}
