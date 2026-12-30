'use client';

import { useId, useState } from 'react';
import { Controller, type Control } from 'react-hook-form';
import { toast } from 'sonner';
import { vendorInputSchema, type VendorDto, type VendorInput } from '@buildora/shared';
import { FormDialog } from '@/components/shared/form/form-dialog';
import { TextareaField, TextField } from '@/components/shared/form/form-fields';
import { applyServerFieldErrors, useYupForm } from '@/components/shared/form/use-yup-form';
import { Checkbox } from '@/components/ui/checkbox';
import { errorText, isInvalidState, isStaleWrite } from '@/features/customers/errors';
import { useCan, useWorkspace } from '@/features/workspace/workspace-context';
import { ApiError } from '@/lib/api-client';
import { useCreateVendor, useRefreshVendor, useUpdateVendor } from './api';

/** Form values for `vendorInputSchema`, from an existing vendor or empty. */
export function vendorFormValues(
  vendor: VendorDto | null,
  defaults: { isSupplier: boolean; isContractor: boolean },
): VendorInput {
  return {
    name: vendor?.name ?? '',
    legalName: vendor?.legalName ?? null,
    isSupplier: vendor?.isSupplier ?? defaults.isSupplier,
    isContractor: vendor?.isContractor ?? defaults.isContractor,
    category: vendor?.category ?? null,
    gstin: vendor?.gstin ?? null,
    pan: vendor?.pan ?? null,
    contactName: vendor?.contactName ?? null,
    phone: vendor?.phone ?? null,
    email: vendor?.email ?? null,
    addressLine: vendor?.addressLine ?? null,
    city: vendor?.city ?? null,
    state: vendor?.state ?? null,
    pincode: vendor?.pincode ?? null,
    paymentTermsDays: vendor?.paymentTermsDays ?? null,
    notes: vendor?.notes ?? null,
  };
}

/**
 * "Supplier" and "Contractor" checkboxes. A kind the member may not manage cannot be
 * switched (the API refuses it anyway); the "choose at least one" error shows below both.
 */
function KindFields({
  control,
  canSupplier,
  canContractor,
}: {
  control: Control<VendorInput>;
  canSupplier: boolean;
  canContractor: boolean;
}) {
  const id = useId();
  return (
    <fieldset className="space-y-2" aria-describedby={`${id}-hint`}>
      <legend className="text-[13px] font-medium">
        Type <span className="text-danger-text">*</span>
      </legend>
      <p id={`${id}-hint`} className="text-xs text-muted-foreground">
        A firm can be both: e.g. an electrical shop that also does wiring work on site.
      </p>
      <div className="flex flex-wrap gap-x-6 gap-y-2">
        <Controller
          control={control}
          name="isSupplier"
          render={({ field }) => (
            <label className="flex cursor-pointer items-center gap-2 text-[13px] has-disabled:cursor-not-allowed has-disabled:opacity-60">
              <Checkbox
                checked={field.value}
                disabled={!canSupplier}
                onCheckedChange={(next) => {
                  field.onChange(next === true);
                }}
              />
              Supplier (materials, services)
            </label>
          )}
        />
        <Controller
          control={control}
          name="isContractor"
          render={({ field, fieldState }) => (
            <>
              <label className="flex cursor-pointer items-center gap-2 text-[13px] has-disabled:cursor-not-allowed has-disabled:opacity-60">
                <Checkbox
                  checked={field.value}
                  disabled={!canContractor}
                  aria-invalid={fieldState.error ? true : undefined}
                  onCheckedChange={(next) => {
                    field.onChange(next === true);
                  }}
                />
                Contractor (site work)
              </label>
              {fieldState.error ? (
                <p role="alert" className="w-full text-xs text-danger-text">
                  {fieldState.error.message}
                </p>
              ) : null}
            </>
          )}
        />
      </div>
    </fieldset>
  );
}

/**
 * Create a vendor (vendor = null) or edit one. Edits send the loaded `version`; when
 * someone else saved meanwhile the latest details are reloaded (the user's changes kept).
 */
export function VendorFormDialog({
  open,
  vendor,
  onClose,
  onCreated,
}: {
  open: boolean;
  vendor: VendorDto | null;
  onClose: () => void;
  onCreated?: (vendor: VendorDto) => void;
}) {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const create = useCreateVendor(orgId);
  const update = useUpdateVendor(orgId);
  const refresh = useRefreshVendor(orgId);
  const canSupplier = useCan('vendor.manage');
  const canContractor = useCan('contractor.manage');
  const [formError, setFormError] = useState<string | null>(null);
  const form = useYupForm(vendorInputSchema, {
    values: vendorFormValues(vendor, {
      isSupplier: canSupplier,
      isContractor: !canSupplier && canContractor,
    }),
    resetOptions: { keepDirtyValues: true },
  });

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
      title={vendor ? `Edit ${vendor.name}` : 'New vendor'}
      description={
        vendor ? undefined : 'Business details now. Bank details are added on the vendor’s page.'
      }
      submitLabel={vendor ? 'Save changes' : 'Create vendor'}
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit(async (values) => {
        setFormError(null);
        try {
          if (vendor) {
            await update.mutateAsync({
              vendorId: vendor.id,
              input: { ...values, version: vendor.version },
            });
            toast.success('Vendor saved');
          } else {
            const created = await create.mutateAsync(values);
            toast.success(`Vendor ${created.vendorCode} created`);
            onCreated?.(created);
          }
          close();
        } catch (e) {
          if (vendor && isStaleWrite(e) && !(e instanceof ApiError && e.details.length > 0)) {
            setFormError(
              'Someone else changed this vendor while you were editing. The latest details are now shown (your changes are kept). Check them and save again.',
            );
            await refresh(vendor.id);
          } else if (vendor && isInvalidState(e)) {
            setFormError(errorText(e, 'This vendor can no longer be changed.'));
            await refresh(vendor.id);
          } else if (e instanceof ApiError && e.details.length > 0) {
            const rest = applyServerFieldErrors(form, e.details);
            if (rest.length > 0) setFormError(rest.join(' '));
          } else {
            setFormError(errorText(e, 'Could not save the vendor.'));
          }
        }
      })}
    >
      <TextField control={form.control} name="name" label="Name" required autoComplete="off" />
      <KindFields control={form.control} canSupplier={canSupplier} canContractor={canContractor} />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          control={form.control}
          name="legalName"
          label="Registered name"
          hint="As on the GST certificate, if different"
        />
        <TextField
          control={form.control}
          name="category"
          label="Supplies or trade"
          placeholder="e.g. Cement & steel, Electrical"
        />
        <TextField
          control={form.control}
          name="gstin"
          label="GSTIN"
          placeholder="27ABCDE1234F1Z5"
          autoComplete="off"
        />
        <TextField
          control={form.control}
          name="pan"
          label="PAN"
          placeholder="ABCDE1234F"
          autoComplete="off"
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <TextField control={form.control} name="contactName" label="Contact person" />
        <TextField
          control={form.control}
          name="phone"
          label="Phone"
          type="tel"
          inputMode="tel"
          autoComplete="off"
        />
        <TextField
          control={form.control}
          name="email"
          label="Email"
          type="email"
          inputMode="email"
          autoComplete="off"
        />
      </div>
      <TextField control={form.control} name="addressLine" label="Address" />
      <div className="grid gap-4 sm:grid-cols-3">
        <TextField control={form.control} name="city" label="City" />
        <TextField control={form.control} name="state" label="State" />
        <TextField
          control={form.control}
          name="pincode"
          label="PIN code"
          inputMode="numeric"
          autoComplete="off"
        />
      </div>
      <TextField
        control={form.control}
        name="paymentTermsDays"
        label="Payment terms (days)"
        inputMode="numeric"
        hint="Days after the bill date by which they expect payment"
        className="sm:max-w-60"
      />
      <TextareaField control={form.control} name="notes" label="Notes" />
    </FormDialog>
  );
}
