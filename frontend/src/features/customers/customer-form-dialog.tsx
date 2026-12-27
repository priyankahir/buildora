'use client';

import { useState } from 'react';
import { useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import { customerInputSchema, type CustomerDto } from '@buildora/shared';
import { FormDialog } from '@/components/shared/form/form-dialog';
import { applyServerFieldErrors, useYupForm } from '@/components/shared/form/use-yup-form';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { ApiError } from '@/lib/api-client';
import { useCreateCustomer, useRefreshCustomer, useUpdateCustomer } from './api';
import { CustomerDuplicateWarning } from './customer-duplicate-warning';
import { CustomerFormFields, customerFormValues } from './customer-form-fields';
import { errorText, isInvalidState, isStaleWrite } from './errors';

/**
 * Create a customer (customer = null) or edit one. Edits send the `version` that was
 * loaded; if someone else saved meanwhile the latest details are reloaded (the user's
 * own changes are kept) and they are asked to check and save again.
 */
export function CustomerFormDialog({
  open,
  customer,
  onClose,
  onCreated,
}: {
  open: boolean;
  customer: CustomerDto | null;
  onClose: () => void;
  onCreated?: (customer: CustomerDto) => void;
}) {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const create = useCreateCustomer(orgId);
  const update = useUpdateCustomer(orgId);
  const refresh = useRefreshCustomer(orgId);
  const [formError, setFormError] = useState<string | null>(null);
  const form = useYupForm(customerInputSchema, {
    values: customerFormValues(customer),
    // When newer details arrive (after a version conflict), keep what the user typed.
    resetOptions: { keepDirtyValues: true },
  });
  const [phone, email] = useWatch({ control: form.control, name: ['phone', 'email'] });
  // When editing, only a phone/email that was changed is worth a duplicate warning.
  const checkPhone = customer && phone === customer.phone ? '' : phone;
  const checkEmail = customer && (email ?? '') === (customer.email ?? '') ? '' : email;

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
      title={customer ? `Edit ${customer.fullName}` : 'New customer'}
      description={
        customer
          ? undefined
          : 'Contact details now. PAN and Aadhaar can be recorded on the customer’s page.'
      }
      submitLabel={customer ? 'Save changes' : 'Create customer'}
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit(async (values) => {
        setFormError(null);
        try {
          if (customer) {
            await update.mutateAsync({
              customerId: customer.id,
              input: { ...values, version: customer.version },
            });
            toast.success('Customer saved');
          } else {
            const created = await create.mutateAsync(values);
            toast.success(`Customer ${created.customerCode} created`);
            onCreated?.(created);
          }
          close();
        } catch (e) {
          if (customer && isStaleWrite(e)) {
            setFormError(
              'Someone else changed this customer while you were editing. The latest details are now shown (your changes are kept). Check them and save again.',
            );
            await refresh(customer.id);
          } else if (customer && isInvalidState(e)) {
            setFormError(errorText(e, 'This customer can no longer be changed.'));
            await refresh(customer.id);
          } else if (e instanceof ApiError && e.details.length > 0) {
            const rest = applyServerFieldErrors(form, e.details);
            if (rest.length > 0) setFormError(rest.join(' '));
          } else {
            setFormError(errorText(e, 'Could not save the customer.'));
          }
        }
      })}
    >
      <CustomerFormFields
        control={form.control}
        contactNotice={
          <CustomerDuplicateWarning
            phone={checkPhone}
            email={checkEmail}
            excludeCustomerId={customer?.id}
            className="mt-3"
          />
        }
      />
    </FormDialog>
  );
}
