'use client';

import type { ReactNode } from 'react';
import type { Control, FieldPath, FieldValues } from 'react-hook-form';
import type { CustomerDto, CustomerInput } from '@buildora/shared';
import { TextareaField, TextField } from '@/components/shared/form/form-fields';

/**
 * Form values for `customerInputSchema`, from an existing customer or empty. Use it as
 * `useYupForm(customerInputSchema, { values: customerFormValues(customer) })`, or with
 * a lead's contact details as `{ ...customerFormValues(null), fullName, phone, email }`.
 */
export function customerFormValues(customer: CustomerDto | null): CustomerInput {
  return {
    fullName: customer?.fullName ?? '',
    phone: customer?.phone ?? '',
    alternatePhone: customer?.alternatePhone ?? null,
    email: customer?.email ?? null,
    dateOfBirth: customer?.dateOfBirth ?? null,
    occupation: customer?.occupation ?? null,
    addressLine: customer?.addressLine ?? null,
    city: customer?.city ?? null,
    state: customer?.state ?? null,
    pincode: customer?.pincode ?? null,
    notes: customer?.notes ?? null,
  };
}

/**
 * The customer's profile fields (`customerInputSchema`), for any form that contains
 * them. `prefix` places them under a nested object, e.g. `prefix="customer."` for the
 * lead conversion form (`leadConvertSchema.customer`).
 */
export function CustomerFormFields<T extends FieldValues>({
  control,
  prefix = '',
  showNotes = true,
  contactNotice,
}: {
  control: Control<T>;
  prefix?: '' | `${string}.`;
  showNotes?: boolean;
  /** Shown right under the phone/email fields, e.g. <CustomerDuplicateWarning className="mt-3" />. */
  contactNotice?: ReactNode;
}) {
  const name = (field: keyof CustomerInput) => `${prefix}${field}` as FieldPath<T>;
  return (
    <>
      <TextField
        control={control}
        name={name('fullName')}
        label="Full name"
        required
        autoComplete="off"
      />
      <div>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            control={control}
            name={name('phone')}
            label="Phone"
            required
            type="tel"
            inputMode="tel"
            autoComplete="off"
            hint="Indian numbers need no +91"
          />
          <TextField
            control={control}
            name={name('alternatePhone')}
            label="Alternate phone"
            type="tel"
            inputMode="tel"
            autoComplete="off"
          />
          <TextField
            control={control}
            name={name('email')}
            label="Email"
            type="email"
            inputMode="email"
            autoComplete="off"
          />
          <TextField
            control={control}
            name={name('dateOfBirth')}
            label="Date of birth"
            placeholder="YYYY-MM-DD"
            autoComplete="off"
          />
        </div>
        {contactNotice}
      </div>
      <TextField control={control} name={name('occupation')} label="Occupation" />
      <TextField control={control} name={name('addressLine')} label="Address" />
      <div className="grid gap-4 sm:grid-cols-3">
        <TextField control={control} name={name('city')} label="City" />
        <TextField control={control} name={name('state')} label="State" />
        <TextField
          control={control}
          name={name('pincode')}
          label="PIN code"
          inputMode="numeric"
          autoComplete="off"
        />
      </div>
      {showNotes ? <TextareaField control={control} name={name('notes')} label="Notes" /> : null}
    </>
  );
}
