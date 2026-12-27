'use client';

import { UserRoundCheck } from 'lucide-react';
import { useState } from 'react';
import { useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import {
  customerInputSchema,
  type CustomerInput,
  type DuplicateCustomerMatchDto,
  type LeadDto,
} from '@buildora/shared';
import { FormDialog } from '@/components/shared/form/form-dialog';
import { TextareaField, TextField } from '@/components/shared/form/form-fields';
import { useYupForm } from '@/components/shared/form/use-yup-form';
import { SearchInput } from '@/components/shared/search-input';
import { Skeleton } from '@/components/ui/skeleton';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { cn } from '@/lib/utils';
import { useConvertLead, useCustomerSearch, useDuplicateCheck } from './api';
import { DuplicateWarning } from './duplicate-warning';
import { applyFormError, errorText } from './errors';
import { Segmented } from './follow-ups-tab';

type Mode = 'new' | 'existing';
type ChosenCustomer = Pick<DuplicateCustomerMatchDto, 'id' | 'customerCode' | 'fullName'>;

/** The new customer starts with the lead's contact details. */
function prefill(lead: LeadDto): CustomerInput {
  return {
    fullName: lead.fullName,
    phone: lead.phone,
    alternatePhone: null,
    email: lead.email,
    dateOfBirth: null,
    occupation: null,
    addressLine: null,
    city: lead.city,
    state: null,
    pincode: null,
    notes: null,
  };
}

/** Pick an existing customer: search by name, code, phone or email. */
function CustomerPicker({
  open,
  chosen,
  onChoose,
}: {
  open: boolean;
  chosen: ChosenCustomer | null;
  onChoose: (customer: ChosenCustomer) => void;
}) {
  const { context } = useWorkspace();
  const [q, setQ] = useState('');
  const results = useCustomerSearch(context.organization.id, q, open);
  const rows = results.data?.data ?? [];
  const list = chosen && !rows.some((c) => c.id === chosen.id) ? [chosen, ...rows] : rows;

  return (
    <div className="grid gap-3">
      <SearchInput
        value={q}
        onChange={setQ}
        placeholder="Search name, customer code, phone or email"
        aria-label="Search customers"
        className="sm:w-full"
      />
      {results.isPending ? (
        <div className="space-y-2">
          <Skeleton className="h-12" />
          <Skeleton className="h-12" />
        </div>
      ) : results.isError ? (
        <p role="alert" className="text-[13px] text-danger-text">
          {errorText(results.error, 'Could not search customers.')}
        </p>
      ) : list.length === 0 ? (
        <p className="rounded-md bg-muted/50 px-3 py-4 text-center text-[13px] text-muted-foreground">
          {q ? 'No customer matches this search.' : 'No customers yet.'}
        </p>
      ) : (
        <fieldset className="grid gap-1.5">
          <legend className="sr-only">Customer to link</legend>
          {list.map((c) => (
            <label
              key={c.id}
              className={cn(
                'flex cursor-pointer items-center gap-3 rounded-md border px-3 py-2 text-[13px] transition-colors hover:bg-muted/50',
                'has-checked:border-primary has-checked:bg-secondary has-focus-visible:ring-2 has-focus-visible:ring-ring',
              )}
            >
              <input
                type="radio"
                name="existing-customer"
                value={c.id}
                checked={chosen?.id === c.id}
                onChange={() => {
                  onChoose({ id: c.id, customerCode: c.customerCode, fullName: c.fullName });
                }}
                className="size-4 accent-primary"
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{c.fullName}</span>
                <span className="block text-xs text-muted-foreground">
                  <span className="font-mono">{c.customerCode}</span>
                  {'phone' in c ? ` · ${c.phone}` : ''}
                </span>
              </span>
            </label>
          ))}
        </fieldset>
      )}
    </div>
  );
}

/**
 * Convert a lead into a customer: create one from the lead's details, or link a customer
 * who already exists (a repeat buyer). The lead keeps its status; bookings set "Won".
 */
export function ConvertLeadDialog({
  lead,
  open,
  allowNew,
  allowExisting,
  onClose,
}: {
  lead: LeadDto;
  open: boolean;
  allowNew: boolean;
  allowExisting: boolean;
  onClose: () => void;
}) {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const convert = useConvertLead(orgId);
  const [mode, setMode] = useState<Mode>(allowNew ? 'new' : 'existing');
  const [chosen, setChosen] = useState<ChosenCustomer | null>(null);
  const [linking, setLinking] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const form = useYupForm(customerInputSchema, {
    values: prefill(lead),
    resetOptions: { keepDirtyValues: true },
  });
  const [phone, email] = useWatch({ control: form.control, name: ['phone', 'email'] });
  // Before creating a customer, point out ones that already exist (a repeat buyer).
  const duplicates = useDuplicateCheck(
    orgId,
    { phone, email },
    { excludeLeadId: lead.id, enabled: open && mode === 'new' && allowExisting },
  );

  const close = () => {
    onClose();
    setFormError(null);
    setChosen(null);
    setMode(allowNew ? 'new' : 'existing');
    form.reset();
  };

  const succeeded = (updated: LeadDto, created: boolean) => {
    const customer = updated.customer
      ? `customer ${updated.customer.customerCode}`
      : 'the customer';
    toast.success(created ? `Lead converted — ${customer} created` : `Lead linked to ${customer}`);
    close();
  };

  const submitNew = form.handleSubmit(async (values) => {
    setFormError(null);
    try {
      const updated = await convert.mutateAsync({
        leadId: lead.id,
        body: { mode: 'new', customer: values, version: lead.version },
      });
      succeeded(updated, true);
    } catch (e) {
      setFormError(applyFormError(form, e, 'Could not convert the lead.', 'customer.'));
    }
  });

  const submitExisting = async () => {
    setFormError(null);
    if (!chosen) {
      setFormError('Choose the customer to link.');
      return;
    }
    setLinking(true);
    try {
      const updated = await convert.mutateAsync({
        leadId: lead.id,
        body: { mode: 'existing', customerId: chosen.id, version: lead.version },
      });
      succeeded(updated, false);
    } catch (e) {
      setFormError(errorText(e, 'Could not link the customer.'));
    } finally {
      setLinking(false);
    }
  };

  const modes = [
    ...(allowNew ? [{ value: 'new' as const, label: 'New customer' }] : []),
    ...(allowExisting ? [{ value: 'existing' as const, label: 'Existing customer' }] : []),
  ];

  return (
    <FormDialog
      open={open}
      size="lg"
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title="Convert to customer"
      description="Customers hold KYC and bookings. The lead stays in the CRM, linked to the customer."
      submitLabel={mode === 'new' ? 'Create customer' : 'Link customer'}
      isSubmitting={form.formState.isSubmitting || linking}
      formError={formError}
      onSubmit={
        mode === 'new'
          ? submitNew
          : (e) => {
              e.preventDefault();
              void submitExisting();
            }
      }
    >
      {modes.length > 1 ? (
        <Segmented
          label="Convert into"
          value={mode}
          options={modes}
          onChange={(next) => {
            setMode(next);
            setFormError(null);
          }}
        />
      ) : null}

      {mode === 'new' ? (
        <>
          <DuplicateWarning
            matches={duplicates.data}
            show="customers"
            {...(allowExisting
              ? {
                  onUseCustomer: (match: DuplicateCustomerMatchDto) => {
                    setChosen(match);
                    setMode('existing');
                  },
                }
              : {})}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField control={form.control} name="fullName" label="Full name" required />
            <TextField
              control={form.control}
              name="phone"
              label="Phone"
              type="tel"
              inputMode="tel"
              required
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              control={form.control}
              name="alternatePhone"
              label="Alternate phone"
              type="tel"
              inputMode="tel"
            />
            <TextField
              control={form.control}
              name="email"
              label="Email"
              type="email"
              inputMode="email"
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              control={form.control}
              name="dateOfBirth"
              label="Date of birth"
              placeholder="YYYY-MM-DD"
            />
            <TextField control={form.control} name="occupation" label="Occupation" />
          </div>
          <TextField control={form.control} name="addressLine" label="Address" />
          <div className="grid gap-4 sm:grid-cols-3">
            <TextField control={form.control} name="city" label="City" />
            <TextField control={form.control} name="state" label="State" />
            <TextField control={form.control} name="pincode" label="PIN code" inputMode="numeric" />
          </div>
          <TextareaField control={form.control} name="notes" label="Notes" rows={2} />
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <UserRoundCheck aria-hidden className="size-3.5" /> PAN and Aadhaar are added on the
            customer’s page after conversion.
          </p>
        </>
      ) : (
        <CustomerPicker open={open && mode === 'existing'} chosen={chosen} onChoose={setChosen} />
      )}
    </FormDialog>
  );
}
