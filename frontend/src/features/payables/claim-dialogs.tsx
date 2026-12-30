'use client';

import { Plus } from 'lucide-react';
import { useFieldArray, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import {
  EXPENSE_CATEGORIES,
  MAX_CLAIM_LINES,
  PAYABLES_LABELS,
  expenseClaimInputSchema,
  reimbursementInputSchema,
  type ExpenseClaimDetailDto,
  type ExpenseClaimDto,
} from '@buildora/shared';
import { FormDialog } from '@/components/shared/form/form-dialog';
import { SelectField, TextareaField, TextField } from '@/components/shared/form/form-fields';
import { useYupForm } from '@/components/shared/form/use-yup-form';
import { Button } from '@/components/ui/button';
import { financeErrorText } from '@/features/finance/errors';
import { sumAmounts, todayIn } from '@/features/finance/money';
import {
  LinesError,
  RemoveLine,
  useServerErrors,
} from '@/features/procurement/procurement-dialogs';
import { ProjectSelectField } from '@/features/stock/catalog-dialogs';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { formatMoney } from '@/lib/format';
import { useClaimAction, useCreateClaim } from './api';
import { hasFieldErrors, modeOptions, usePayFromOptions } from './payment-dialogs';

const categoryOptions = EXPENSE_CATEGORIES.map((c) => ({
  value: c,
  label: PAYABLES_LABELS.expenseCategory[c],
}));

/**
 * Claim back money spent for work. It goes for approval; after approval finance repays it.
 * Receipts are attached on the claim's page after it is submitted.
 */
export function SubmitClaimDialog({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated?: (claim: ExpenseClaimDetailDto) => void;
}) {
  const { context } = useWorkspace();
  const create = useCreateClaim(context.organization.id);
  const today = todayIn(context.settings.timeZone);
  const emptyLine = () => ({
    expenseDate: today,
    category: 'LOCAL_CONVEYANCE' as const,
    description: '',
    amount: '',
  });
  const defaults = () => ({ title: '', projectId: null, notes: null, lines: [emptyLine()] });
  const form = useYupForm(expenseClaimInputSchema, { defaultValues: defaults() });
  const errors = useServerErrors(form);
  const lines = useFieldArray({ control: form.control, name: 'lines' });
  const watched = useWatch({ control: form.control, name: 'lines' });
  const total = sumAmounts(watched.map((l) => l.amount));

  const close = () => {
    onClose();
    errors.setFormError(null);
    form.reset(defaults());
  };

  return (
    <FormDialog
      open={open}
      size="lg"
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title="New expense claim"
      description="Money you spent for work and want back. After you submit it, attach the receipts on the claim’s page."
      submitLabel="Submit for approval"
      isSubmitting={form.formState.isSubmitting}
      formError={errors.formError}
      onSubmit={form.handleSubmit(async (values) => {
        errors.setFormError(null);
        try {
          const claim = await create.mutateAsync(values);
          toast.success(`${claim.claimNumber} submitted`);
          close();
          onCreated?.(claim);
        } catch (e) {
          errors.handle(e, 'Could not submit the claim.');
        }
      })}
    >
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <TextField
          control={form.control}
          name="title"
          label="Title"
          required
          autoComplete="off"
          placeholder="Site visit to Pune, March"
        />
        <ProjectSelectField
          control={form.control}
          name="projectId"
          label="Project"
          noneLabel="No project (office)"
        />
      </div>
      <fieldset className="space-y-3">
        <legend className="text-[13px] font-medium">Expenses</legend>
        {lines.fields.map((line, i) => (
          <div
            key={line.id}
            role="group"
            aria-label={`Expense ${String(i + 1)}`}
            className="grid items-start gap-3 rounded-lg border p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,2fr)_minmax(0,1fr)_auto]"
          >
            <TextField
              control={form.control}
              name={`lines.${i}.expenseDate`}
              label="Date"
              required
              placeholder="YYYY-MM-DD"
            />
            <SelectField
              control={form.control}
              name={`lines.${i}.category`}
              label="Category"
              required
              options={categoryOptions}
            />
            <TextField
              control={form.control}
              name={`lines.${i}.description`}
              label="What for"
              required
              autoComplete="off"
            />
            <TextField
              control={form.control}
              name={`lines.${i}.amount`}
              label="Amount (₹)"
              required
              inputMode="decimal"
              autoComplete="off"
            />
            <RemoveLine
              index={i}
              name={`expense ${String(i + 1)}`}
              disabled={lines.fields.length === 1}
              onRemove={() => {
                lines.remove(i);
              }}
            />
          </div>
        ))}
        <LinesError
          message={
            form.formState.errors.lines?.root?.message ?? form.formState.errors.lines?.message
          }
        />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={lines.fields.length >= MAX_CLAIM_LINES}
            onClick={() => {
              lines.append(emptyLine());
            }}
          >
            <Plus aria-hidden /> Add expense
          </Button>
          <p className="text-sm">
            Total <span className="tabular font-semibold">{formatMoney(total)}</span>
          </p>
        </div>
      </fieldset>
      <TextareaField control={form.control} name="notes" label="Notes" />
    </FormDialog>
  );
}

/** Repay an approved claim from a bank or cash account; this posts it to the ledger. */
export function ReimburseDialog({
  claim,
  open,
  onClose,
}: {
  claim: ExpenseClaimDto;
  open: boolean;
  onClose: () => void;
}) {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const action = useClaimAction(orgId);
  const payFrom = usePayFromOptions(orgId, open);
  const form = useYupForm(reimbursementInputSchema, {
    defaultValues: {
      paidFromAccountId: '',
      mode: 'IMPS',
      paymentDate: todayIn(context.settings.timeZone),
      referenceNumber: null,
      version: claim.version,
    },
  });
  const errors = useServerErrors(form);

  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={`Reimburse ${claim.claimNumber}?`}
      description={`${formatMoney(claim.total)} to ${claim.claimant.name}.`}
      submitLabel="Record reimbursement"
      isSubmitting={form.formState.isSubmitting}
      formError={errors.formError}
      onSubmit={form.handleSubmit(async (values) => {
        errors.setFormError(null);
        try {
          await action.mutateAsync({ id: claim.id, kind: 'reimburse', input: values });
          toast.success(`${claim.claimNumber} reimbursed`);
          onClose();
        } catch (e) {
          if (hasFieldErrors(e)) errors.handle(e, 'Could not record the reimbursement.');
          else errors.setFormError(financeErrorText(e, 'Could not record the reimbursement.'));
        }
      })}
    >
      <SelectField
        control={form.control}
        name="paidFromAccountId"
        label="Paid from"
        required
        options={payFrom.options}
        placeholder={payFrom.query.isPending ? 'Loading…' : 'Choose a bank or cash account'}
      />
      <SelectField
        control={form.control}
        name="mode"
        label="Paid by"
        required
        options={modeOptions}
      />
      <TextField
        control={form.control}
        name="paymentDate"
        label="Payment date"
        required
        placeholder="YYYY-MM-DD"
        hint="Format YYYY-MM-DD"
      />
      <TextField
        control={form.control}
        name="referenceNumber"
        label="Reference"
        autoComplete="off"
        hint="Bank reference or cheque number (optional)"
      />
    </FormDialog>
  );
}
