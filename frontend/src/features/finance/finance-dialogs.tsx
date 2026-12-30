'use client';

import { useState } from 'react';
import type { FieldValues, UseFormReturn } from 'react-hook-form';
import { toast } from 'sonner';
import {
  invoiceCancelSchema,
  invoiceIssueSchema,
  paymentBounceSchema,
  paymentClearSchema,
  paymentReverseSchema,
  type InvoiceDto,
  type PaymentDto,
} from '@buildora/shared';
import { FormDialog } from '@/components/shared/form/form-dialog';
import { TextareaField, TextField } from '@/components/shared/form/form-fields';
import { applyServerFieldErrors, useYupForm } from '@/components/shared/form/use-yup-form';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { ApiError } from '@/lib/api-client';
import { formatMoney } from '@/lib/format';
import { useInvoiceAction, usePaymentAction } from './api';
import { financeErrorText, needsRefresh } from './errors';
import { todayIn } from './money';

/**
 * Submit handling shared by the finance dialogs: success toast, field errors next to the
 * fields, friendly messages, and `onStale` when the record changed meanwhile.
 */
function useSubmit<T extends FieldValues>(form: UseFormReturn<T>, onStale: () => void) {
  const [formError, setFormError] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>, success: string, after: () => void) => {
    setFormError(null);
    try {
      await fn();
      toast.success(success);
      after();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'VALIDATION_FAILED' && e.details.length > 0) {
        const rest = applyServerFieldErrors(form, e.details);
        if (rest.length > 0) setFormError(rest.join(' '));
        return;
      }
      setFormError(financeErrorText(e, 'Could not save the change.'));
      if (needsRefresh(e)) onStale();
    }
  };
  return { run, formError, setFormError };
}

interface InvoiceDialogProps {
  invoice: InvoiceDto;
  open: boolean;
  onClose: () => void;
  onStale: () => void;
}

export function IssueInvoiceDialog({ invoice, open, onClose, onStale }: InvoiceDialogProps) {
  const { context } = useWorkspace();
  const action = useInvoiceAction(context.organization.id);
  const form = useYupForm(invoiceIssueSchema, {
    values: { issueDate: todayIn(context.settings.timeZone), version: invoice.version },
  });
  const { run, formError, setFormError } = useSubmit(form, onStale);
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
      title="Issue this demand?"
      description={`The customer is asked to pay ${formatMoney(invoice.total)}. Issuing gives the demand its number and records it in the books; it can then only be cancelled, not edited.`}
      submitLabel="Issue demand"
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit((values) =>
        run(
          () => action.mutateAsync({ invoiceId: invoice.id, kind: 'issue', input: values }),
          'Demand issued',
          close,
        ),
      )}
    >
      <TextField
        control={form.control}
        name="issueDate"
        label="Issue date"
        placeholder="YYYY-MM-DD"
        hint="Format YYYY-MM-DD"
      />
    </FormDialog>
  );
}

export function CancelInvoiceDialog({ invoice, open, onClose, onStale }: InvoiceDialogProps) {
  const { context } = useWorkspace();
  const action = useInvoiceAction(context.organization.id);
  const form = useYupForm(invoiceCancelSchema, {
    values: { reason: '', version: invoice.version },
  });
  const { run, formError, setFormError } = useSubmit(form, onStale);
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
      title={`Cancel ${invoice.invoiceNumber ?? 'this draft demand'}?`}
      description={
        invoice.status === 'DRAFT'
          ? 'The draft is discarded and its instalments can be demanded again.'
          : 'An issued demand can be cancelled only while nothing has been paid against it. Its book entry is reversed and its instalments can be demanded again.'
      }
      submitLabel="Cancel demand"
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit((values) =>
        run(
          () => action.mutateAsync({ invoiceId: invoice.id, kind: 'cancel', input: values }),
          'Demand cancelled',
          close,
        ),
      )}
    >
      <TextareaField control={form.control} name="reason" label="Reason" required />
    </FormDialog>
  );
}

interface PaymentDialogProps {
  payment: PaymentDto;
  open: boolean;
  onClose: () => void;
  onStale: () => void;
}

export function ClearPaymentDialog({ payment, open, onClose, onStale }: PaymentDialogProps) {
  const { context } = useWorkspace();
  const action = usePaymentAction(context.organization.id);
  const form = useYupForm(paymentClearSchema, {
    values: { clearedDate: todayIn(context.settings.timeZone), version: payment.version },
  });
  const { run, formError, setFormError } = useSubmit(form, onStale);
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
      title="Mark as cleared"
      description={`The bank has credited ${formatMoney(payment.amount)}. A receipt is issued and the payment is recorded in the books.`}
      submitLabel="Mark cleared"
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit((values) =>
        run(
          () => action.mutateAsync({ paymentId: payment.id, kind: 'clear', input: values }),
          'Payment cleared',
          close,
        ),
      )}
    >
      <TextField
        control={form.control}
        name="clearedDate"
        label="Cleared on"
        placeholder="YYYY-MM-DD"
        hint="Format YYYY-MM-DD"
        required
      />
    </FormDialog>
  );
}

export function BouncePaymentDialog({ payment, open, onClose, onStale }: PaymentDialogProps) {
  const { context } = useWorkspace();
  const action = usePaymentAction(context.organization.id);
  const form = useYupForm(paymentBounceSchema, {
    values: {
      bouncedDate: todayIn(context.settings.timeZone),
      reason: '',
      version: payment.version,
    },
  });
  const { run, formError, setFormError } = useSubmit(form, onStale);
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
      title="Mark as bounced"
      description="The money was not received. The amounts applied to demands are released, and any book entry is reversed."
      submitLabel="Mark bounced"
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit((values) =>
        run(
          () => action.mutateAsync({ paymentId: payment.id, kind: 'bounce', input: values }),
          'Payment marked as bounced',
          close,
        ),
      )}
    >
      <TextField
        control={form.control}
        name="bouncedDate"
        label="Bounced on"
        placeholder="YYYY-MM-DD"
        hint="Format YYYY-MM-DD"
        required
      />
      <TextareaField control={form.control} name="reason" label="Reason" required />
    </FormDialog>
  );
}

export function ReversePaymentDialog({ payment, open, onClose, onStale }: PaymentDialogProps) {
  const { context } = useWorkspace();
  const action = usePaymentAction(context.organization.id);
  const form = useYupForm(paymentReverseSchema, {
    values: { reason: '', version: payment.version },
  });
  const { run, formError, setFormError } = useSubmit(form, onStale);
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
      title={`Reverse ${payment.paymentNumber}?`}
      description="Use this for a payment recorded by mistake. Its book entry is reversed and the demands it paid become due again. Someone other than the person who recorded it must reverse it."
      submitLabel="Reverse payment"
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit((values) =>
        run(
          () => action.mutateAsync({ paymentId: payment.id, kind: 'reverse', input: values }),
          'Payment reversed',
          close,
        ),
      )}
    >
      <TextareaField control={form.control} name="reason" label="Reason" required />
    </FormDialog>
  );
}
