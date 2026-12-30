'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { receiptEmailSchema, type PaymentDto } from '@buildora/shared';
import { FormDialog } from '@/components/shared/form/form-dialog';
import { TextField } from '@/components/shared/form/form-fields';
import { applyServerFieldErrors, useYupForm } from '@/components/shared/form/use-yup-form';
import { PdfButton } from '@/features/documents/pdf-button';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { ApiError } from '@/lib/api-client';
import { financePdfPath, useEmailReceipt } from './api';
import { financeErrorText } from './errors';

/** "Download receipt" for a payment that has one (first copy ORIGINAL, later DUPLICATE). */
export function DownloadReceiptButton({
  paymentId,
  receiptNumber,
  iconOnly = false,
}: {
  paymentId: string;
  receiptNumber: string;
  iconOnly?: boolean;
}) {
  return (
    <PdfButton
      path={financePdfPath.receipt(paymentId)}
      label="Download receipt"
      ariaLabel={iconOnly ? `Download receipt ${receiptNumber}` : undefined}
      fallbackName={`${receiptNumber}.pdf`}
      errorText={financeErrorText}
      variant={iconOnly ? 'ghost' : 'outline'}
      size={iconOnly ? 'icon-sm' : 'default'}
      iconOnly={iconOnly}
    />
  );
}

/** Email the receipt: blank address = the customer's email on file. */
export function EmailReceiptDialog({
  payment,
  open,
  onClose,
}: {
  payment: Pick<PaymentDto, 'id' | 'receipt' | 'customer'>;
  open: boolean;
  onClose: () => void;
}) {
  const { context } = useWorkspace();
  const email = useEmailReceipt(context.organization.id);
  const form = useYupForm(receiptEmailSchema, { defaultValues: { to: '' } });
  const [formError, setFormError] = useState<string | null>(null);
  const close = () => {
    onClose();
    setFormError(null);
    form.reset({ to: '' });
  };
  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title={`Email receipt ${payment.receipt?.receiptNumber ?? ''}`.trim()}
      description={`The receipt PDF is sent to ${payment.customer.fullName}. Leave the address blank to use the customer's email on file.`}
      submitLabel="Send receipt"
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit(async (values) => {
        setFormError(null);
        try {
          await email.mutateAsync({ paymentId: payment.id, input: { to: values.to ?? null } });
          toast.success('Receipt sent');
          close();
        } catch (e) {
          if (e instanceof ApiError && e.code === 'VALIDATION_FAILED' && e.details.length > 0) {
            const rest = applyServerFieldErrors(form, e.details);
            if (rest.length > 0) setFormError(rest.join(' '));
            return;
          }
          setFormError(financeErrorText(e, 'Could not send the receipt.'));
        }
      })}
    >
      <TextField
        control={form.control}
        name="to"
        label="Send to (optional)"
        type="email"
        autoComplete="off"
        placeholder="Customer's email on file"
        hint="Blank = the customer's email on file."
      />
    </FormDialog>
  );
}
