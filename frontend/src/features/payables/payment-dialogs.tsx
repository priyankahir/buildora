'use client';

import { useId, useState } from 'react';
import { useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import {
  BANK_TRANSFER_MODES,
  FINANCE_LABELS,
  PAYMENT_MODES,
  vendorPaymentInputSchema,
  vendorPaymentPaidSchema,
  type PaymentMode,
  type VendorPaymentDetailDto,
  type VendorPaymentDto,
} from '@buildora/shared';
import { FormDialog } from '@/components/shared/form/form-dialog';
import { SelectField, TextareaField, TextField } from '@/components/shared/form/form-fields';
import { useYupForm } from '@/components/shared/form/use-yup-form';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { useDepositAccounts } from '@/features/finance/api';
import { financeErrorText } from '@/features/finance/errors';
import { sumAmounts, todayIn } from '@/features/finance/money';
import { LinesError, useServerErrors } from '@/features/procurement/procurement-dialogs';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { ApiError } from '@/lib/api-client';
import { formatMoney } from '@/lib/format';
import {
  useCreateVendorPayment,
  usePayableBills,
  useVendorOptions,
  useVendorPaymentAction,
} from './api';
import { day } from './common';

export const modeOptions = PAYMENT_MODES.map((m) => ({
  value: m,
  label: FINANCE_LABELS.paymentMode[m],
}));
/** Field errors go next to the fields; anything else is said in finance terms. */
export const hasFieldErrors = (e: unknown) => e instanceof ApiError && e.details.length > 0;

export const isBankTransfer = (mode: PaymentMode | undefined) =>
  mode !== undefined && BANK_TRANSFER_MODES.includes(mode);

/** A fresh key per dialog opening (the parent mounts the dialog only while it is open). */
function newIdempotencyKey(): string {
  return crypto.randomUUID();
}

/** The deposit (bank and cash) accounts money can be paid from. */
export function usePayFromOptions(orgId: string, enabled: boolean) {
  const accounts = useDepositAccounts(orgId, enabled);
  return {
    query: accounts,
    options: (accounts.data ?? [])
      .filter((a) => a.isActive)
      .map((a) => ({ value: a.id, label: `${a.code} · ${a.name}` })),
  };
}

/**
 * Prepare a payment to a vendor against one or more unpaid bills. It then waits for
 * approval; after that it is paid from the bank and marked as paid. The Idempotency-Key is
 * created once when the dialog opens, so retrying never prepares it twice.
 */
export function PrepareVendorPaymentDialog({
  open,
  onClose,
  onCreated,
  vendorId: initialVendorId = '',
}: {
  open: boolean;
  onClose: () => void;
  onCreated?: (payment: VendorPaymentDetailDto) => void;
  vendorId?: string;
}) {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const create = useCreateVendorPayment(orgId);
  const [idempotencyKey] = useState(newIdempotencyKey);
  const vendors = useVendorOptions(orgId, open);
  const payFrom = usePayFromOptions(orgId, open);
  const form = useYupForm(vendorPaymentInputSchema, {
    defaultValues: {
      vendorId: initialVendorId,
      mode: 'NEFT',
      paidFromAccountId: '',
      notes: null,
      allocations: [],
    },
  });
  const errors = useServerErrors(form);
  const vendorId = useWatch({ control: form.control, name: 'vendorId' });
  const mode = useWatch({ control: form.control, name: 'mode' });
  const bills = usePayableBills(orgId, vendorId, open);
  /** Picked bills and the amount to pay on each, per vendor (a vendor change starts over). */
  const [picks, setPicks] = useState<{ vendorId: string; amounts: Record<string, string> }>({
    vendorId: initialVendorId,
    amounts: {},
  });
  const amounts = picks.vendorId === vendorId ? picks.amounts : {};
  const payable = (bills.data ?? []).filter((b) => Number(b.outstandingAmount) > 0);
  const allocations = payable
    .filter((b) => b.id in amounts)
    .map((b) => ({ billId: b.id, amount: (amounts[b.id] ?? '').trim() }));
  const total = sumAmounts(allocations.map((a) => a.amount));
  const tableId = useId();

  const setAmount = (billId: string, amount: string | null) => {
    const next = { ...amounts };
    if (amount === null) delete next[billId];
    else next[billId] = amount;
    setPicks({ vendorId, amounts: next });
  };

  const vendorOptions = (vendors.data ?? [])
    .filter((v) => !v.archivedAt)
    .map((v) => ({ value: v.id, label: `${v.name} (${v.vendorCode})` }));
  const allocationError =
    form.formState.errors.allocations?.root?.message ?? form.formState.errors.allocations?.message;

  return (
    <FormDialog
      open={open}
      size="lg"
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title="Prepare a vendor payment"
      description="Choose the bills to pay. The payment then waits for approval before the money is sent."
      submitLabel="Send for approval"
      isSubmitting={form.formState.isSubmitting}
      formError={errors.formError}
      onSubmit={(event) => {
        form.setValue('allocations', allocations);
        return form.handleSubmit(async (values) => {
          errors.setFormError(null);
          try {
            const payment = await create.mutateAsync({ idempotencyKey, input: values });
            toast.success(`${payment.paymentNumber} sent for approval`);
            onClose();
            onCreated?.(payment);
          } catch (e) {
            if (hasFieldErrors(e)) errors.handle(e, 'Could not prepare the payment.');
            else errors.setFormError(financeErrorText(e, 'Could not prepare the payment.'));
          }
        })(event);
      }}
    >
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <SelectField
          control={form.control}
          name="vendorId"
          label="Vendor"
          required
          options={vendorOptions}
          placeholder={vendors.isPending ? 'Loading…' : 'Choose a vendor'}
        />
        <SelectField
          control={form.control}
          name="mode"
          label="Paid by"
          required
          options={modeOptions}
          hint={
            isBankTransfer(mode)
              ? 'To the vendor’s approved bank account'
              : 'Cheque, cash or other: no bank account needed'
          }
        />
        <SelectField
          control={form.control}
          name="paidFromAccountId"
          label="Paid from"
          required
          options={payFrom.options}
          placeholder={payFrom.query.isPending ? 'Loading…' : 'Choose a bank or cash account'}
        />
      </div>
      <fieldset className="space-y-2">
        <legend className="text-[13px] font-medium">Bills to pay</legend>
        {!vendorId ? (
          <p className="text-sm text-muted-foreground">
            Choose a vendor to see their unpaid bills.
          </p>
        ) : bills.isPending ? (
          <p className="text-sm text-muted-foreground">Loading bills…</p>
        ) : bills.isError ? (
          <p className="text-sm text-danger-text">The bills could not be loaded.</p>
        ) : payable.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            This vendor has no unpaid bills (bills already in a payment are not shown).
          </p>
        ) : (
          <ul className="divide-y rounded-lg border" aria-describedby={tableId}>
            {payable.map((b) => {
              const picked = b.id in amounts;
              const checkId = `${tableId}-${b.id}`;
              return (
                <li key={b.id} className="flex flex-wrap items-center gap-3 p-3">
                  <Checkbox
                    id={checkId}
                    checked={picked}
                    onCheckedChange={(checked) => {
                      setAmount(b.id, checked === true ? b.outstandingAmount : null);
                    }}
                  />
                  <label htmlFor={checkId} className="min-w-0 flex-1 text-sm">
                    <span className="font-medium">{b.billNumber}</span>{' '}
                    <span className="text-muted-foreground">
                      · invoice {b.supplierInvoiceNumber} ·{' '}
                      {b.dueDate ? `due ${day(b.dueDate)}` : day(b.invoiceDate)}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      To pay {formatMoney(b.outstandingAmount)}
                    </span>
                  </label>
                  <Input
                    aria-label={`Amount for ${b.billNumber}`}
                    className="w-36 text-right tabular"
                    inputMode="decimal"
                    autoComplete="off"
                    disabled={!picked}
                    value={amounts[b.id] ?? ''}
                    onChange={(e) => {
                      setAmount(b.id, e.target.value);
                    }}
                  />
                </li>
              );
            })}
          </ul>
        )}
        <p id={tableId} className="text-sm">
          Total <span className="tabular font-semibold">{formatMoney(total)}</span>
        </p>
        <LinesError message={allocationError} />
      </fieldset>
      <TextareaField control={form.control} name="notes" label="Notes" />
    </FormDialog>
  );
}

/** The money went out: record the date and the bank reference. */
export function MarkPaidDialog({
  payment,
  open,
  onClose,
}: {
  payment: VendorPaymentDto;
  open: boolean;
  onClose: () => void;
}) {
  const { context } = useWorkspace();
  const action = useVendorPaymentAction(context.organization.id);
  const form = useYupForm(vendorPaymentPaidSchema, {
    defaultValues: {
      paymentDate: todayIn(context.settings.timeZone),
      referenceNumber: null,
      version: payment.version,
    },
  });
  const errors = useServerErrors(form);
  const cash = payment.mode === 'CASH';

  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={`Mark ${payment.paymentNumber} as paid?`}
      description={`${formatMoney(payment.amount)} to ${payment.vendor.name} from ${payment.paidFrom.name}. This posts the payment to the ledger.`}
      submitLabel="Mark as paid"
      isSubmitting={form.formState.isSubmitting}
      formError={errors.formError}
      onSubmit={form.handleSubmit(async (values) => {
        errors.setFormError(null);
        try {
          await action.mutateAsync({ id: payment.id, kind: 'paid', input: values });
          toast.success(`${payment.paymentNumber} marked as paid`);
          onClose();
        } catch (e) {
          if (hasFieldErrors(e)) errors.handle(e, 'Could not mark it as paid.');
          else errors.setFormError(financeErrorText(e, 'Could not mark it as paid.'));
        }
      })}
    >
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
        label={payment.mode === 'CHEQUE' ? 'Cheque number' : 'Bank reference (UTR)'}
        required={!cash}
        autoComplete="off"
        hint={cash ? 'Optional for cash' : undefined}
      />
    </FormDialog>
  );
}
