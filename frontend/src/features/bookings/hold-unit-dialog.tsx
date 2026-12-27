'use client';

import { useState } from 'react';
import { useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import { bookingHoldSchema, type BookingDto } from '@buildora/shared';
import { FormDialog } from '@/components/shared/form/form-dialog';
import { SelectField, TextareaField } from '@/components/shared/form/form-fields';
import { applyServerFieldErrors, useYupForm } from '@/components/shared/form/use-yup-form';
import { useCustomer } from '@/features/customers/api';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { ApiError } from '@/lib/api-client';
import { useHoldUnit } from './api';
import { CustomerPicker, type PickedCustomer } from './customer-picker';
import { bookingErrorText } from './errors';

const NO_LEAD = 'none';

/**
 * Put an available unit on hold for a customer. The hold lasts as long as the
 * organization's hold time (24 hours by default); confirm the booking before then.
 */
export function HoldUnitDialog({
  unit,
  open,
  onClose,
  onHeld,
}: {
  unit: { id: string; unitNumber: string; buildingName: string };
  open: boolean;
  onClose: () => void;
  onHeld: (booking: BookingDto) => void;
}) {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const hold = useHoldUnit(orgId);
  const [chosen, setChosen] = useState<PickedCustomer | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const form = useYupForm(bookingHoldSchema, {
    values: { unitId: unit.id, customerId: '', leadId: null, salesMemberId: null, notes: null },
  });
  const leadValue = useWatch({ control: form.control, name: 'leadId' });
  // The customer's leads (already converted to them) can be linked; open ones only.
  const customer = useCustomer(orgId, chosen?.id ?? '', open && Boolean(chosen));
  const leadOptions = [
    { value: NO_LEAD, label: 'No lead' },
    ...(customer.data?.leads ?? [])
      .filter((l) => l.canView && l.status !== 'WON')
      .map((l) => ({
        value: l.id,
        label: l.projectName ? `${l.fullName} · ${l.projectName}` : l.fullName,
      })),
  ];
  const customerError = form.formState.errors.customerId?.message;

  const close = () => {
    onClose();
    setChosen(null);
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
      title={`Hold ${unit.buildingName} ${unit.unitNumber}`}
      description="Reserves the unit for this customer for a limited time. Nobody else can book it until the hold is confirmed, released or runs out."
      submitLabel="Put on hold"
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit(async (values) => {
        setFormError(null);
        try {
          const booking = await hold.mutateAsync({
            ...values,
            leadId: values.leadId === NO_LEAD ? null : values.leadId,
          });
          toast.success(`Unit on hold · ${booking.bookingNumber}`);
          close();
          onHeld(booking);
        } catch (e) {
          if (e instanceof ApiError && e.code === 'VALIDATION_FAILED' && e.details.length > 0) {
            const rest = applyServerFieldErrors(form, e.details);
            if (rest.length > 0) setFormError(rest.join(' '));
            return;
          }
          setFormError(bookingErrorText(e, 'Could not put the unit on hold.'));
        }
      })}
    >
      <div className="grid gap-1.5">
        <p className="text-[13px] font-medium">
          Customer
          <span aria-hidden className="text-danger-text">
            *
          </span>
        </p>
        <CustomerPicker
          open={open}
          label="Customer"
          chosen={chosen}
          onChoose={(c) => {
            setChosen(c);
            form.setValue('customerId', c.id, { shouldValidate: true });
            form.setValue('leadId', null);
          }}
        />
        {customerError ? (
          <p className="text-xs text-danger-text" aria-live="polite">
            {customerError}
          </p>
        ) : null}
      </div>
      {chosen && leadOptions.length > 1 ? (
        <SelectField
          control={form.control}
          name="leadId"
          label="Lead this sale came from"
          hint="The lead is marked as won when the booking is confirmed."
          options={leadOptions}
          placeholder={leadValue ? undefined : 'No lead'}
        />
      ) : null}
      <TextareaField control={form.control} name="notes" label="Notes (optional)" />
    </FormDialog>
  );
}
