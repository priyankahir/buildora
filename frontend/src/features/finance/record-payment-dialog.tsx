'use client';

import { useId, useState } from 'react';
import { Controller, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import {
  FINANCE_LABELS,
  MODES_NEEDING_CLEARANCE,
  moneyToPaise,
  PAYMENT_MODES,
  paymentRecordSchema,
  type InvoiceSummaryDto,
  type PaymentDto,
  type PaymentMode,
} from '@buildora/shared';
import { FormDialog } from '@/components/shared/form/form-dialog';
import {
  FieldShell,
  SelectField,
  TextareaField,
  TextField,
} from '@/components/shared/form/form-fields';
import { applyServerFieldErrors, useYupForm } from '@/components/shared/form/use-yup-form';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { ApiError } from '@/lib/api-client';
import { formatMoney } from '@/lib/format';
import { useDepositAccounts, useRecordPayment } from './api';
import { financeErrorText } from './errors';
import { paiseToAmount, parseAmount, todayIn } from './money';

const modeOptions = PAYMENT_MODES.map((m) => ({ value: m, label: FINANCE_LABELS.paymentMode[m] }));
const needsClearance = (mode: PaymentMode | undefined) =>
  mode !== undefined && MODES_NEEDING_CLEARANCE.includes(mode);

/** A fresh key per dialog opening (the parent remounts the dialog with a new `key`). */
function newIdempotencyKey(): string {
  return crypto.randomUUID();
}

/**
 * Record money received for a booking. The Idempotency-Key is created once when the
 * dialog opens and reused on every submit, so retrying after a timeout or a double click
 * never records the payment twice.
 */
export function RecordPaymentDialog({
  bookingId,
  openDemands,
  open,
  onClose,
  onRecorded,
}: {
  bookingId: string;
  /** Issued, unpaid demands of the booking (oldest due first). */
  openDemands: InvoiceSummaryDto[];
  open: boolean;
  onClose: () => void;
  onRecorded?: (payment: PaymentDto) => void;
}) {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const record = useRecordPayment(orgId);
  const accounts = useDepositAccounts(orgId, open);
  const [idempotencyKey] = useState(newIdempotencyKey);
  const [formError, setFormError] = useState<string | null>(null);
  const [autoAllocate, setAutoAllocate] = useState(true);
  const [split, setSplit] = useState<Record<string, string>>({});
  const clearedId = useId();
  const autoId = useId();

  const bank = accounts.data?.find((a) => a.systemKey === 'BANK') ?? accounts.data?.[0];
  const form = useYupForm(paymentRecordSchema, {
    values: {
      bookingId,
      amount: '',
      mode: 'NEFT',
      referenceNumber: null,
      bankName: null,
      paymentDate: todayIn(context.settings.timeZone),
      depositAccountId: bank?.id ?? '',
      cleared: true,
      notes: null,
    },
    resetOptions: { keepDirtyValues: true },
  });
  const mode = useWatch({ control: form.control, name: 'mode' }) as PaymentMode | undefined;
  const cheque = needsClearance(mode);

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
      title="Record payment"
      description="Money received from the customer for this booking. Cheques are recorded now and cleared when the bank credits them."
      submitLabel="Record payment"
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit(async (values) => {
        setFormError(null);
        let allocations: { invoiceId: string; amount: string }[] | undefined;
        if (!autoAllocate) {
          allocations = [];
          let total = 0;
          for (const d of openDemands) {
            const typed = (split[d.id] ?? '').trim();
            if (!typed) continue;
            const paise = parseAmount(typed);
            if (paise === null || paise <= 0) {
              setFormError(`Enter a valid amount for ${d.invoiceNumber ?? 'the demand'}.`);
              return;
            }
            if (paise > moneyToPaise(d.outstanding)) {
              setFormError(
                `${d.invoiceNumber ?? 'A demand'} has only ${formatMoney(d.outstanding)} outstanding.`,
              );
              return;
            }
            total += paise;
            allocations.push({ invoiceId: d.id, amount: paiseToAmount(paise) });
          }
          if (total > moneyToPaise(values.amount)) {
            setFormError('The amounts applied to demands are more than the payment.');
            return;
          }
        }
        try {
          const payment = await record.mutateAsync({
            idempotencyKey,
            input: {
              ...values,
              cleared: cheque ? false : values.cleared,
              ...(allocations ? { allocations } : {}),
            },
          });
          toast.success(
            payment.receipt
              ? `Payment recorded · receipt ${payment.receipt.receiptNumber}`
              : 'Payment recorded',
          );
          onRecorded?.(payment);
          close();
        } catch (e) {
          if (e instanceof ApiError && e.code === 'VALIDATION_FAILED' && e.details.length > 0) {
            const rest = applyServerFieldErrors(form, e.details);
            if (rest.length > 0) setFormError(rest.join(' '));
            return;
          }
          setFormError(financeErrorText(e, 'Could not record the payment.'));
        }
      })}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          control={form.control}
          name="amount"
          label="Amount (₹)"
          inputMode="decimal"
          required
        />
        <SelectField
          control={form.control}
          name="mode"
          label="Mode"
          options={modeOptions}
          required
        />
        <TextField
          control={form.control}
          name="paymentDate"
          label="Payment date"
          placeholder="YYYY-MM-DD"
          hint="Format YYYY-MM-DD"
          required
        />
        <SelectField
          control={form.control}
          name="depositAccountId"
          label="Received into"
          options={(accounts.data ?? []).map((a) => ({
            value: a.id,
            label: `${a.code} · ${a.name}`,
          }))}
          placeholder={accounts.isPending ? 'Loading accounts…' : 'Choose an account'}
          required
        />
        <TextField
          control={form.control}
          name="referenceNumber"
          label={cheque ? 'Cheque number' : 'Reference (UTR / transaction id)'}
        />
        <TextField control={form.control} name="bankName" label="Bank" />
      </div>

      <Controller
        control={form.control}
        name="cleared"
        render={({ field }) => (
          <div className="flex items-start gap-2 text-[13px]">
            <Checkbox
              id={clearedId}
              checked={cheque ? false : field.value !== false}
              disabled={cheque}
              onCheckedChange={(v) => {
                field.onChange(v === true);
              }}
            />
            <label htmlFor={clearedId}>
              Money already received in the account
              <span className="block text-xs text-muted-foreground">
                {cheque
                  ? 'Cheques are cleared later, when the bank credits them; the receipt is issued then.'
                  : 'A receipt is issued immediately.'}
              </span>
            </label>
          </div>
        )}
      />

      <fieldset className="space-y-2">
        <legend className="text-[13px] font-medium">Apply to demands</legend>
        <div className="flex items-start gap-2 text-[13px]">
          <Checkbox
            id={autoId}
            checked={autoAllocate}
            onCheckedChange={(v) => {
              setAutoAllocate(v === true);
            }}
          />
          <label htmlFor={autoId}>
            Automatically, oldest due first
            <span className="block text-xs text-muted-foreground">
              Anything not needed for open demands stays as an advance on the booking.
            </span>
          </label>
        </div>
        {!autoAllocate ? (
          openDemands.length === 0 ? (
            <p className="text-[13px] text-muted-foreground">
              No open demands: the whole amount stays as an advance.
            </p>
          ) : (
            <ul className="divide-y rounded-md border">
              {openDemands.map((d) => (
                <li
                  key={d.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                >
                  <FieldShell
                    id={`alloc-${d.id}`}
                    label={`${d.invoiceNumber ?? 'Demand'} · ${formatMoney(d.outstanding)} outstanding`}
                    className="w-full"
                  >
                    <Input
                      id={`alloc-${d.id}`}
                      inputMode="decimal"
                      value={split[d.id] ?? ''}
                      onChange={(e) => {
                        const value = e.target.value;
                        setSplit((prev) => ({ ...prev, [d.id]: value }));
                      }}
                    />
                  </FieldShell>
                </li>
              ))}
            </ul>
          )
        ) : null}
      </fieldset>

      <TextareaField control={form.control} name="notes" label="Notes" rows={2} />
    </FormDialog>
  );
}
