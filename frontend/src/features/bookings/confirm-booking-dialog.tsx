'use client';

import { AlertTriangle, Trash2, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { useFieldArray, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import {
  BOOKING_LABELS,
  MAX_CO_APPLICANTS,
  bookingConfirmSchema,
  type BookingDto,
  type BookingQuoteDto,
} from '@buildora/shared';
import { FormDialog } from '@/components/shared/form/form-dialog';
import { SelectField, TextField } from '@/components/shared/form/form-fields';
import { applyServerFieldErrors, useYupForm } from '@/components/shared/form/use-yup-form';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useDebouncedValue } from '@/features/crm/time';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { ApiError } from '@/lib/api-client';
import { formatDate, formatMoney } from '@/lib/format';
import { useBookingAction, useBookingQuote, usePaymentPlans, useRefreshBooking } from './api';
import { CustomerPicker, type PickedCustomer } from './customer-picker';
import { bookingErrorText, errorText, needsRefresh } from './errors';

const AMOUNT = /^\d{1,16}(\.\d{1,2})?$/;

function QuoteSummary({ quote }: { quote: BookingQuoteDto }) {
  const { context } = useWorkspace();
  return (
    <div className="space-y-3">
      <ul className="divide-y rounded-md border text-[13px]">
        {quote.components.map((c) => (
          <li
            key={`${c.componentType}-${c.label}`}
            className="flex justify-between gap-3 px-3 py-1.5"
          >
            <span>
              {c.label}
              {Number(c.gstRate) > 0 ? (
                <span className="text-muted-foreground"> · GST {c.gstRate}%</span>
              ) : null}
            </span>
            <span className="tabular-nums">{formatMoney(c.amount)}</span>
          </li>
        ))}
        <li className="flex justify-between gap-3 px-3 py-1.5">
          <span>Discount</span>
          <span className="tabular-nums">− {formatMoney(quote.discountAmount)}</span>
        </li>
        <li className="flex justify-between gap-3 px-3 py-1.5">
          <span>GST</span>
          <span className="tabular-nums">{formatMoney(quote.gstAmount)}</span>
        </li>
        <li className="flex justify-between gap-3 bg-muted/40 px-3 py-2 font-semibold">
          <span>Agreement value</span>
          <span className="tabular-nums" data-testid="quote-agreement-value">
            {formatMoney(quote.agreementValue)}
          </span>
        </li>
      </ul>
      {quote.schedule.length > 0 ? (
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-[13px]">
            <caption className="sr-only">Instalments preview</caption>
            <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-1.5 font-medium">
                  Instalment
                </th>
                <th scope="col" className="px-3 py-1.5 font-medium">
                  Due
                </th>
                <th scope="col" className="px-3 py-1.5 text-right font-medium">
                  Amount incl. GST
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {quote.schedule.map((s) => (
                <tr key={`${s.label}-${s.percentage}`}>
                  <td className="px-3 py-1.5">
                    {s.label} <span className="text-muted-foreground">({s.percentage}%)</span>
                  </td>
                  <td className="px-3 py-1.5 whitespace-nowrap">
                    {s.dueDate
                      ? formatDate(`${s.dueDate}T00:00:00Z`, { timeZone: 'UTC' })
                      : BOOKING_LABELS.planTrigger[s.trigger]}
                  </td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{formatMoney(s.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <p className="text-xs text-muted-foreground">
        Due dates count from today ({context.settings.timeZone}); the final schedule starts on the
        day the booking is confirmed.
      </p>
    </div>
  );
}

/**
 * Confirm a hold: payment plan, discount, booking amount, co-applicants. The price is
 * previewed live (the server prices it again on save). When a reason for approval
 * applies, the booking is sent for approval instead of confirmed.
 */
export function ConfirmBookingDialog({
  booking,
  open,
  onClose,
}: {
  booking: BookingDto;
  open: boolean;
  onClose: () => void;
}) {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const action = useBookingAction(orgId);
  const refresh = useRefreshBooking(orgId);
  const plans = usePaymentPlans(orgId, { projectId: booking.project.id }, open);
  const [formError, setFormError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [names, setNames] = useState<Record<string, PickedCustomer>>({});

  const form = useYupForm(bookingConfirmSchema, {
    values: {
      paymentPlanId: '',
      discountAmount: '0',
      discountReason: null,
      bookingAmount: null,
      bookingAmountReference: null,
      coApplicants: [],
      channelPartnerName: booking.channelPartnerName,
      version: booking.version,
    },
  });
  const coApplicants = useFieldArray({ control: form.control, name: 'coApplicants' });
  const [planId, discount] = useWatch({
    control: form.control,
    name: ['paymentPlanId', 'discountAmount'],
  });
  const quoteParams = useDebouncedValue(
    {
      paymentPlanId: planId || undefined,
      discountAmount: AMOUNT.test((discount ?? '').trim()) ? (discount ?? '0').trim() : '0',
    },
    300,
  );
  const quote = useBookingQuote(orgId, booking.id, quoteParams, open);
  const reasons = quote.data?.approvalReasons ?? [];
  const needsApproval = reasons.length > 0;

  const planOptions = (plans.data ?? []).map((p) => ({
    value: p.id,
    label: p.project ? p.name : `${p.name} (all projects)`,
  }));

  const close = () => {
    onClose();
    setFormError(null);
    setPicking(false);
    form.reset();
  };

  return (
    <FormDialog
      open={open}
      size="lg"
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title={`Confirm ${booking.bookingNumber}`}
      description={`${booking.unit.buildingName} ${booking.unit.unitNumber} for ${booking.customer.fullName}. The price is frozen from the unit as it is now.`}
      submitLabel={needsApproval ? 'Send for approval' : 'Confirm booking'}
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit(async (values) => {
        setFormError(null);
        if (Number(values.discountAmount) > 0 && !values.discountReason) {
          form.setError('discountReason', {
            type: 'required',
            message: 'Give a reason for the discount',
          });
          return;
        }
        try {
          const result = await action.mutateAsync({
            bookingId: booking.id,
            kind: 'confirm',
            input: values,
          });
          toast.success(
            result.status === 'PENDING_APPROVAL' ? 'Sent for approval' : 'Booking confirmed',
          );
          close();
        } catch (e) {
          if (e instanceof ApiError && e.code === 'VALIDATION_FAILED' && e.details.length > 0) {
            const rest = applyServerFieldErrors(form, e.details);
            if (rest.length > 0) setFormError(rest.join(' '));
            return;
          }
          setFormError(bookingErrorText(e, 'Could not confirm the booking.'));
          if (needsRefresh(e)) await refresh(booking.id);
        }
      })}
    >
      {plans.isError ? (
        <p role="alert" className="text-[13px] text-danger-text">
          {errorText(plans.error, 'Could not load payment plans.')}
        </p>
      ) : !plans.isPending && planOptions.length === 0 ? (
        <p
          role="alert"
          className="rounded-md bg-warning-soft px-3 py-2 text-[13px] text-warning-text"
        >
          No payment plan is available for this project. Create one under Settings → Payment plans.
        </p>
      ) : null}
      <SelectField
        control={form.control}
        name="paymentPlanId"
        label="Payment plan"
        required
        options={planOptions}
        placeholder={plans.isPending ? 'Loading plans…' : 'Choose a plan'}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          control={form.control}
          name="discountAmount"
          label="Discount on base price (₹)"
          inputMode="decimal"
        />
        <TextField control={form.control} name="discountReason" label="Discount reason" />
        <TextField
          control={form.control}
          name="bookingAmount"
          label="Booking amount received (₹)"
          inputMode="decimal"
          hint="Recorded for reference; payments are entered in Finance."
        />
        <TextField
          control={form.control}
          name="bookingAmountReference"
          label="Cheque / UTR reference"
        />
      </div>
      <TextField
        control={form.control}
        name="channelPartnerName"
        label="Channel partner (broker)"
      />

      <fieldset className="grid gap-2">
        <legend className="text-[13px] font-medium">Co-applicants</legend>
        {coApplicants.fields.length === 0 ? (
          <p className="text-[13px] text-muted-foreground">
            None. The customer is the only applicant.
          </p>
        ) : (
          <ul className="grid gap-2">
            {coApplicants.fields.map((field, i) => {
              const person = names[field.customerId];
              return (
                <li
                  key={field.id}
                  className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2"
                >
                  <span className="min-w-0 flex-1 text-[13px]">
                    <span className="font-medium">{person?.fullName ?? 'Customer'}</span>{' '}
                    <span className="font-mono text-xs text-muted-foreground">
                      {person?.customerCode}
                    </span>
                  </span>
                  <Input
                    aria-label={`Relation of ${person?.fullName ?? 'co-applicant'}`}
                    placeholder="Relation, e.g. spouse"
                    className="h-8 w-40"
                    maxLength={60}
                    {...form.register(`coApplicants.${i}.relation`)}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove ${person?.fullName ?? 'co-applicant'}`}
                    onClick={() => {
                      coApplicants.remove(i);
                    }}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
        {picking ? (
          <div className="rounded-md border p-3">
            <CustomerPicker
              open={picking}
              label="Co-applicant"
              chosen={null}
              exclude={[booking.customer.id, ...coApplicants.fields.map((f) => f.customerId)]}
              onChoose={(c) => {
                setNames((prev) => ({ ...prev, [c.id]: c }));
                coApplicants.append({ customerId: c.id, relation: null });
                setPicking(false);
              }}
            />
          </div>
        ) : coApplicants.fields.length < MAX_CO_APPLICANTS ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="w-fit"
            onClick={() => {
              setPicking(true);
            }}
          >
            <UserPlus aria-hidden /> Add co-applicant
          </Button>
        ) : null}
      </fieldset>

      <section aria-label="Price preview" className="grid gap-2">
        <h3 className="text-[13px] font-semibold">Price preview</h3>
        {quote.isPending ? (
          <Skeleton className="h-32" />
        ) : quote.isError ? (
          <p role="alert" className="text-[13px] text-danger-text">
            {bookingErrorText(quote.error, 'Could not price this booking.')}
          </p>
        ) : (
          <QuoteSummary quote={quote.data} />
        )}
        {needsApproval ? (
          <div
            role="status"
            className="flex gap-2 rounded-md bg-warning-soft px-3 py-2 text-[13px] text-warning-text"
          >
            <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" />
            <div>
              <p className="font-medium">This booking will wait for approval:</p>
              <ul className="list-disc pl-4">
                {reasons.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </div>
          </div>
        ) : null}
      </section>
    </FormDialog>
  );
}
