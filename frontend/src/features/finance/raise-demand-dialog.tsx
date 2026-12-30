'use client';

import { useId, useState } from 'react';
import { Controller, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import { BOOKING_LABELS, invoiceCreateSchema, type BookingScheduleItemDto } from '@buildora/shared';
import { FormDialog } from '@/components/shared/form/form-dialog';
import { TextareaField, TextField } from '@/components/shared/form/form-fields';
import { applyServerFieldErrors, useYupForm } from '@/components/shared/form/use-yup-form';
import { Checkbox } from '@/components/ui/checkbox';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { ApiError } from '@/lib/api-client';
import { formatMoney } from '@/lib/format';
import { useCreateInvoice, useInvoiceAction } from './api';
import { financeErrorText } from './errors';
import { sumAmounts, todayIn } from './money';

/**
 * Raise a demand for instalments of a booking that are not demanded yet. The demand is
 * created as a draft; members who may issue demands can issue it in the same step.
 */
export function RaiseDemandDialog({
  bookingId,
  instalments,
  canIssue,
  open,
  onClose,
}: {
  bookingId: string;
  /** The booking's schedule (only PENDING rows can be demanded). */
  instalments: BookingScheduleItemDto[];
  canIssue: boolean;
  open: boolean;
  onClose: () => void;
}) {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const create = useCreateInvoice(orgId);
  const action = useInvoiceAction(orgId);
  const issueId = useId();
  const [issueNow, setIssueNow] = useState(canIssue);
  const [formError, setFormError] = useState<string | null>(null);
  const pending = instalments.filter((s) => s.status === 'PENDING');
  const form = useYupForm(invoiceCreateSchema, {
    values: {
      bookingId,
      scheduleItemIds: [],
      dueDate: todayIn(context.settings.timeZone),
      notes: null,
    },
    resetOptions: { keepDirtyValues: true },
  });
  const chosen = useWatch({ control: form.control, name: 'scheduleItemIds' }) ?? [];
  const total = sumAmounts(pending.filter((s) => chosen.includes(s.id)).map((s) => s.total));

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
      title="Raise a demand"
      description="Ask the customer to pay the chosen instalments by the due date."
      submitLabel={issueNow ? 'Create and issue' : 'Create draft'}
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit(async (values) => {
        setFormError(null);
        try {
          const draft = await create.mutateAsync(values);
          if (issueNow) {
            const issued = await action.mutateAsync({
              invoiceId: draft.id,
              kind: 'issue',
              input: { issueDate: null, version: draft.version },
            });
            toast.success(`Demand ${issued.invoiceNumber ?? ''} issued`.trim());
          } else {
            toast.success('Draft demand created');
          }
          close();
        } catch (e) {
          if (e instanceof ApiError && e.code === 'VALIDATION_FAILED' && e.details.length > 0) {
            const rest = applyServerFieldErrors(form, e.details);
            if (rest.length > 0) setFormError(rest.join(' '));
            return;
          }
          setFormError(financeErrorText(e, 'Could not raise the demand.'));
        }
      })}
    >
      {pending.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">
          Every instalment has already been demanded.
        </p>
      ) : (
        <Controller
          control={form.control}
          name="scheduleItemIds"
          render={({ field, fieldState }) => (
            <fieldset className="space-y-1">
              <legend className="mb-1 text-[13px] font-medium">Instalments</legend>
              <ul className="divide-y rounded-md border">
                {pending.map((s) => {
                  const id = `demand-item-${s.id}`;
                  const checked = (field.value ?? []).includes(s.id);
                  return (
                    <li key={s.id} className="flex items-center gap-3 px-3 py-2 text-[13px]">
                      <Checkbox
                        id={id}
                        checked={checked}
                        onCheckedChange={(v) => {
                          const current = field.value ?? [];
                          field.onChange(
                            v === true ? [...current, s.id] : current.filter((x) => x !== s.id),
                          );
                        }}
                      />
                      <label htmlFor={id} className="flex flex-1 flex-wrap justify-between gap-2">
                        <span>
                          {s.label}{' '}
                          <span className="text-muted-foreground">
                            ({s.percentage}% ·{' '}
                            {s.dueDate ?? BOOKING_LABELS.planTrigger[s.trigger].toLowerCase()})
                          </span>
                        </span>
                        <span className="tabular-nums">{formatMoney(s.total)}</span>
                      </label>
                    </li>
                  );
                })}
              </ul>
              {fieldState.error ? (
                <p className="text-xs text-danger-text">{fieldState.error.message}</p>
              ) : null}
              <p role="status" className="text-right text-[13px] font-medium tabular-nums">
                Total {formatMoney(total)}
              </p>
            </fieldset>
          )}
        />
      )}
      <TextField
        control={form.control}
        name="dueDate"
        label="Due date"
        placeholder="YYYY-MM-DD"
        hint="Format YYYY-MM-DD"
        required
      />
      <TextareaField control={form.control} name="notes" label="Notes for the customer" rows={2} />
      {canIssue ? (
        <div className="flex items-start gap-2 text-[13px]">
          <Checkbox
            id={issueId}
            checked={issueNow}
            onCheckedChange={(v) => {
              setIssueNow(v === true);
            }}
          />
          <label htmlFor={issueId}>
            Issue now
            <span className="block text-xs text-muted-foreground">
              Gives it a demand number and records it in the books. Leave unticked to keep a draft.
            </span>
          </label>
        </div>
      ) : null}
    </FormDialog>
  );
}
