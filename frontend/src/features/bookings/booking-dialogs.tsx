'use client';

import { useState } from 'react';
import type { FieldValues, UseFormReturn } from 'react-hook-form';
import { toast } from 'sonner';
import {
  bookingAgreementSchema,
  bookingCancelSchema,
  bookingDecisionSchema,
  bookingRegistrationSchema,
  bookingReleaseSchema,
  bookingTransferSchema,
  type BookingDto,
} from '@buildora/shared';
import { FormDialog } from '@/components/shared/form/form-dialog';
import { TextareaField, TextField } from '@/components/shared/form/form-fields';
import { applyServerFieldErrors, useYupForm } from '@/components/shared/form/use-yup-form';
import { useBookingStatement } from '@/features/finance/api';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { ApiError } from '@/lib/api-client';
import { formatMoney } from '@/lib/format';
import { useBookingAction, useRefreshBooking } from './api';
import { CustomerPicker, type PickedCustomer } from './customer-picker';
import { bookingErrorText, needsRefresh } from './errors';

export type BookingDialogKind =
  'release' | 'approve' | 'reject' | 'agreement' | 'registration' | 'cancel' | 'transfer';

interface DialogProps {
  booking: BookingDto;
  open: boolean;
  onClose: () => void;
  /** After a transfer: the successor booking. */
  onDone?: (result: BookingDto) => void;
}

/**
 * Shared submit handling: success toast, friendly booking errors, field errors next to
 * fields, and a reload of the booking when it changed meanwhile.
 */
function useSubmit<T extends FieldValues>(booking: BookingDto, form: UseFormReturn<T>) {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const action = useBookingAction(orgId);
  const refresh = useRefreshBooking(orgId);
  const [formError, setFormError] = useState<string | null>(null);

  const run = async (
    vars: Parameters<typeof action.mutateAsync>[0],
    success: string,
    after: (result: BookingDto) => void,
  ) => {
    setFormError(null);
    try {
      const result = await action.mutateAsync(vars);
      toast.success(success);
      after(result);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'VALIDATION_FAILED' && e.details.length > 0) {
        const rest = applyServerFieldErrors(form, e.details);
        if (rest.length > 0) setFormError(rest.join(' '));
        return;
      }
      setFormError(bookingErrorText(e, 'Could not update the booking.'));
      if (needsRefresh(e)) await refresh(booking.id);
    }
  };
  return { run, formError, setFormError };
}

export function ReleaseDialog({ booking, open, onClose }: DialogProps) {
  const form = useYupForm(bookingReleaseSchema, {
    values: { reason: null, version: booking.version },
  });
  const { run, formError, setFormError } = useSubmit(booking, form);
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
      title={`Release the hold on ${booking.unit.unitNumber}?`}
      description="The unit becomes available again for anyone to book."
      submitLabel="Release hold"
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit((values) =>
        run({ bookingId: booking.id, kind: 'release', input: values }, 'Hold released', close),
      )}
    >
      <TextareaField control={form.control} name="reason" label="Reason (optional)" />
    </FormDialog>
  );
}

export function DecisionDialog({
  booking,
  open,
  onClose,
  decision,
}: DialogProps & { decision: 'APPROVED' | 'REJECTED' }) {
  const form = useYupForm(bookingDecisionSchema, {
    values: { decision, reason: null, version: booking.version },
  });
  const { run, formError, setFormError } = useSubmit(booking, form);
  const close = () => {
    onClose();
    setFormError(null);
    form.reset();
  };
  const approving = decision === 'APPROVED';
  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title={approving ? `Approve ${booking.bookingNumber}?` : `Reject ${booking.bookingNumber}?`}
      description={
        approving
          ? `The booking is confirmed at ${formatMoney(booking.agreementValue)}: the unit is booked and the payment schedule starts today.`
          : 'The booking is cancelled and the unit becomes available again.'
      }
      submitLabel={approving ? 'Approve booking' : 'Reject booking'}
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit((values) => {
        if (!approving && !values.reason) {
          form.setError('reason', { type: 'required', message: 'Give a reason for rejecting' });
          return;
        }
        return run(
          { bookingId: booking.id, kind: 'decision', input: values },
          approving ? 'Booking approved' : 'Booking rejected',
          close,
        );
      })}
    >
      <TextareaField
        control={form.control}
        name="reason"
        label={approving ? 'Note (optional)' : 'Reason'}
        required={!approving}
      />
    </FormDialog>
  );
}

export function AgreementDialog({ booking, open, onClose }: DialogProps) {
  const form = useYupForm(bookingAgreementSchema, {
    values: { agreementDate: '', agreementNumber: null, version: booking.version },
  });
  const { run, formError, setFormError } = useSubmit(booking, form);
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
      title="Record the sale agreement"
      description="Enter the date the agreement for sale was signed."
      submitLabel="Save agreement"
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit((values) =>
        run(
          { bookingId: booking.id, kind: 'agreement', input: values },
          'Agreement recorded',
          close,
        ),
      )}
    >
      <TextField
        control={form.control}
        name="agreementDate"
        label="Agreement date"
        placeholder="YYYY-MM-DD"
        hint="Format YYYY-MM-DD; not in the future"
        required
      />
      <TextField control={form.control} name="agreementNumber" label="Agreement number" />
    </FormDialog>
  );
}

export function RegistrationDialog({ booking, open, onClose }: DialogProps) {
  const form = useYupForm(bookingRegistrationSchema, {
    values: { registrationDate: '', registrationNumber: null, version: booking.version },
  });
  const { run, formError, setFormError } = useSubmit(booking, form);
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
      title="Record the registration"
      description="The sale deed was registered: the unit is marked as sold."
      submitLabel="Save registration"
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit((values) =>
        run(
          { bookingId: booking.id, kind: 'registration', input: values },
          'Registration recorded',
          close,
        ),
      )}
    >
      <TextField
        control={form.control}
        name="registrationDate"
        label="Registration date"
        placeholder="YYYY-MM-DD"
        hint="Format YYYY-MM-DD; not before the agreement date"
        required
      />
      <TextField
        control={form.control}
        name="registrationNumber"
        label="Registration (document) number"
      />
    </FormDialog>
  );
}

export function CancelDialog({ booking, open, onClose }: DialogProps) {
  // Display only; the server computes the refund exactly. "Paid" is every cleared payment
  // of the booking, including advances not yet applied to a demand.
  const { context } = useWorkspace();
  const statement = useBookingStatement(context.organization.id, booking.id, open);
  const paidText = statement.data
    ? formatMoney(statement.data.received)
    : statement.isError
      ? 'not available'
      : 'loading…';
  const form = useYupForm(bookingCancelSchema, {
    values: { reason: '', deductionAmount: '0', version: booking.version },
  });
  const { run, formError, setFormError } = useSubmit(booking, form);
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
      title={`Cancel ${booking.bookingNumber}?`}
      description="The unit becomes available again, unpaid instalments and open demands are cancelled, and the money paid (less the charges kept) is recorded as a refund due."
      submitLabel="Cancel booking"
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit((values) =>
        run({ bookingId: booking.id, kind: 'cancel', input: values }, 'Booking cancelled', close),
      )}
    >
      <p className="rounded-md bg-muted/60 px-3 py-2 text-[13px]">
        Paid so far: <span className="font-semibold tabular-nums">{paidText}</span>
      </p>
      <TextareaField control={form.control} name="reason" label="Reason" required />
      <TextField
        control={form.control}
        name="deductionAmount"
        label="Cancellation charges kept (₹)"
        inputMode="decimal"
        hint="Cannot be more than the amount paid; the rest is refundable."
      />
    </FormDialog>
  );
}

export function TransferDialog({ booking, open, onClose, onDone }: DialogProps) {
  const [chosen, setChosen] = useState<PickedCustomer | null>(null);
  const form = useYupForm(bookingTransferSchema, {
    values: { customerId: '', transferFee: '0', reason: null, version: booking.version },
  });
  const { run, formError, setFormError } = useSubmit(booking, form);
  const close = () => {
    onClose();
    setFormError(null);
    setChosen(null);
    form.reset();
  };
  const customerError = form.formState.errors.customerId?.message;
  return (
    <FormDialog
      open={open}
      size="lg"
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title={`Transfer ${booking.bookingNumber} to a new owner`}
      description="This booking closes as transferred and a new booking for the new owner takes over the unit, the price and the unpaid instalments."
      submitLabel="Transfer booking"
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit((values) =>
        run(
          { bookingId: booking.id, kind: 'transfer', input: values },
          'Booking transferred',
          (result) => {
            close();
            onDone?.(result);
          },
        ),
      )}
    >
      <div className="grid gap-1.5">
        <p className="text-[13px] font-medium">
          New owner
          <span aria-hidden className="text-danger-text">
            *
          </span>
        </p>
        <CustomerPicker
          open={open}
          label="New owner"
          chosen={chosen}
          exclude={[booking.customer.id]}
          onChoose={(c) => {
            setChosen(c);
            form.setValue('customerId', c.id, { shouldValidate: true });
          }}
        />
        {customerError ? (
          <p className="text-xs text-danger-text" aria-live="polite">
            {customerError}
          </p>
        ) : null}
      </div>
      <TextField
        control={form.control}
        name="transferFee"
        label="Transfer fee (₹)"
        inputMode="decimal"
      />
      <TextareaField control={form.control} name="reason" label="Reason (optional)" />
    </FormDialog>
  );
}
