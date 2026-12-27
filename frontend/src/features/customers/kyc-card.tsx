'use client';

import { BadgeCheck, Eye, EyeOff, IdCard, Lock, ShieldX, Timer } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { Controller, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import * as yup from 'yup';
import {
  AADHAAR_PATTERN,
  kycDecisionSchema,
  kycInputSchema,
  type CustomerDetailDto,
  type CustomerKycDto,
  type KycInput,
} from '@buildora/shared';
import { ConfirmationDialog } from '@/components/shared/confirmation-dialog';
import { FormDialog } from '@/components/shared/form/form-dialog';
import { FieldShell, TextareaField } from '@/components/shared/form/form-fields';
import { applyServerFieldErrors, useYupForm } from '@/components/shared/form/use-yup-form';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { useCan, useWorkspace } from '@/features/workspace/workspace-context';
import { ApiError } from '@/lib/api-client';
import { formatDate } from '@/lib/format';
import { useKycDecision, useRefreshCustomer, useRevealPan, useSaveKyc } from './api';
import { KycStatusBadge } from './customer-badges';
import { DetailCard } from './detail-card';
import { errorText, isInvalidState, isStaleWrite } from './errors';
import { useFocusReturn } from './use-focus-return';

/** How long a revealed PAN stays on screen. */
export const PAN_REVEAL_SECONDS = 30;

const STALE_KYC =
  'Someone else updated these KYC details meanwhile. The latest details are now shown: check them and try again.';

// ─── Record / update numbers ─────────────────────────────────────────────────────

/** The shared API schema's message for one number, or null when it is valid. */
function numberError(field: 'pan' | 'aadhaar', value: string): string | null {
  if (field === 'aadhaar') {
    const digits = value.replace(/[\s-]/g, '');
    if (/^\d{12}$/.test(digits) && !AADHAAR_PATTERN.test(digits)) {
      return 'Aadhaar numbers never start with 0 or 1';
    }
  }
  try {
    kycInputSchema.validateSyncAt(field, { [field]: value });
    return null;
  } catch (e) {
    return e instanceof yup.ValidationError ? e.message : 'Check this number';
  }
}

/**
 * Form state, not the API body: in the API an empty string means "remove", here a blank
 * field means "keep what is recorded" and removing is an explicit choice. Each number
 * is validated by the shared `kycInputSchema`; `kycPayload` builds the API body.
 */
const kycFormSchema = yup.object({
  pan: yup
    .string()
    .default('')
    .test('pan', function check(value) {
      const { removePan } = this.parent as { removePan?: boolean };
      if (removePan || !value?.trim()) return true;
      const message = numberError('pan', value);
      return message ? this.createError({ message }) : true;
    }),
  removePan: yup.boolean().default(false),
  aadhaar: yup
    .string()
    .default('')
    .test('aadhaar', function check(value) {
      const { removeAadhaar } = this.parent as { removeAadhaar?: boolean };
      if (removeAadhaar || !value?.trim()) return true;
      const message = numberError('aadhaar', value);
      return message ? this.createError({ message }) : true;
    }),
  removeAadhaar: yup.boolean().default(false),
});
type KycFormValues = yup.InferType<typeof kycFormSchema>;

const EMPTY_KYC_FORM: KycFormValues = {
  pan: '',
  removePan: false,
  aadhaar: '',
  removeAadhaar: false,
};

/** API body: a key left out keeps the stored number, null removes it. Null = nothing to do. */
export function kycPayload(values: KycFormValues, kyc: CustomerKycDto | null): KycInput | null {
  const input: KycInput = {};
  if (values.removePan) input.pan = null;
  else if (values.pan.trim()) input.pan = values.pan.trim().toUpperCase();
  if (values.removeAadhaar) input.aadhaar = null;
  else if (values.aadhaar.trim()) input.aadhaar = values.aadhaar.replace(/[\s-]/g, '');
  if (input.pan === undefined && input.aadhaar === undefined) return null;
  if (kyc) input.version = kyc.version;
  return input;
}

function describedBy(id: string, error?: string, hint?: string) {
  return error ? `${id}-error` : hint ? `${id}-hint` : undefined;
}

function KycFormDialog({
  open,
  customerId,
  kyc,
  onClose,
}: {
  open: boolean;
  customerId: string;
  kyc: CustomerKycDto | null;
  onClose: () => void;
}) {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const save = useSaveKyc(orgId);
  const refresh = useRefreshCustomer(orgId);
  const panId = useId();
  const aadhaarId = useId();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useYupForm(kycFormSchema, { defaultValues: EMPTY_KYC_FORM });
  const [removePan, removeAadhaar] = useWatch({
    control: form.control,
    name: ['removePan', 'removeAadhaar'],
  });

  // Typed numbers must not linger in memory after the dialog closes.
  const close = () => {
    onClose();
    setFormError(null);
    form.reset(EMPTY_KYC_FORM);
  };

  const panHint = kyc?.panMasked
    ? `Recorded: ${kyc.panMasked}. Leave blank to keep it.`
    : '5 letters, 4 digits and 1 letter, e.g. ABCPE1234F.';
  const aadhaarHint = `Only the last 4 digits are stored; the full number is never saved. Spaces are fine.${
    kyc?.aadhaarMasked ? ` Recorded: ${kyc.aadhaarMasked}. Leave blank to keep it.` : ''
  }`;

  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title={kyc ? 'Update KYC details' : 'Record KYC details'}
      description="The PAN is stored encrypted and shown masked; only people allowed to view identity documents can see it in full, and every view is recorded."
      submitLabel={kyc ? 'Save KYC details' : 'Record KYC details'}
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit(async (values) => {
        setFormError(null);
        const input = kycPayload(values, kyc);
        if (!input) {
          setFormError('Enter a PAN or an Aadhaar number, or choose a number to remove.');
          return;
        }
        try {
          await save.mutateAsync({ customerId, input });
          toast.success(kyc ? 'KYC details updated' : 'KYC details recorded');
          close();
        } catch (e) {
          if (isStaleWrite(e)) {
            setFormError(STALE_KYC);
            await refresh(customerId);
          } else if (isInvalidState(e)) {
            setFormError(errorText(e, 'These KYC details can no longer be changed.'));
            await refresh(customerId);
          } else if (e instanceof ApiError && e.details.length > 0) {
            const rest = applyServerFieldErrors(form, e.details);
            if (rest.length > 0) setFormError(rest.join(' '));
          } else {
            setFormError(errorText(e, 'Could not save the KYC details.'));
          }
        }
      })}
    >
      <Controller
        control={form.control}
        name="pan"
        render={({ field, fieldState }) => {
          const error = fieldState.error?.message;
          return (
            <FieldShell id={panId} label="PAN" hint={panHint} error={error}>
              <Input
                {...field}
                id={panId}
                value={field.value}
                onChange={(e) => {
                  field.onChange(e.target.value.toUpperCase());
                }}
                disabled={removePan}
                maxLength={10}
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                placeholder={kyc?.panMasked ? 'Leave blank to keep' : 'ABCPE1234F'}
                className="font-mono uppercase placeholder:normal-case"
                aria-invalid={error ? true : undefined}
                aria-describedby={describedBy(panId, error, panHint)}
              />
            </FieldShell>
          );
        }}
      />
      {kyc?.panMasked ? (
        <Controller
          control={form.control}
          name="removePan"
          render={({ field }) => (
            <label className="-mt-2 flex cursor-pointer items-center gap-2 text-[13px]">
              <Checkbox
                checked={field.value}
                onCheckedChange={(next) => {
                  field.onChange(next === true);
                  if (next === true) {
                    form.setValue('pan', '');
                    form.clearErrors('pan');
                  }
                }}
              />
              Remove the recorded PAN ({kyc.panMasked})
            </label>
          )}
        />
      ) : null}

      <Controller
        control={form.control}
        name="aadhaar"
        render={({ field, fieldState }) => {
          const error = fieldState.error?.message;
          return (
            <FieldShell id={aadhaarId} label="Aadhaar number" hint={aadhaarHint} error={error}>
              <Input
                {...field}
                id={aadhaarId}
                value={field.value}
                disabled={removeAadhaar}
                inputMode="numeric"
                maxLength={14}
                autoComplete="off"
                spellCheck={false}
                placeholder={kyc?.aadhaarMasked ? 'Leave blank to keep' : '1234 5678 9012'}
                className="font-mono placeholder:normal-case"
                aria-invalid={error ? true : undefined}
                aria-describedby={describedBy(aadhaarId, error, aadhaarHint)}
              />
            </FieldShell>
          );
        }}
      />
      {kyc?.aadhaarMasked ? (
        <Controller
          control={form.control}
          name="removeAadhaar"
          render={({ field }) => (
            <label className="-mt-2 flex cursor-pointer items-center gap-2 text-[13px]">
              <Checkbox
                checked={field.value}
                onCheckedChange={(next) => {
                  field.onChange(next === true);
                  if (next === true) {
                    form.setValue('aadhaar', '');
                    form.clearErrors('aadhaar');
                  }
                }}
              />
              Remove the recorded Aadhaar number ({kyc.aadhaarMasked})
            </label>
          )}
        />
      ) : null}

      {kyc && kyc.status !== 'PENDING' ? (
        <p className="rounded-md bg-warning-soft px-3 py-2 text-[13px] text-warning-text">
          Changing or removing a number sets the KYC back to “Pending verification”.
        </p>
      ) : null}
    </FormDialog>
  );
}

// ─── Reject (reason required) ────────────────────────────────────────────────────

function KycRejectDialog({
  open,
  customerId,
  kyc,
  onClose,
}: {
  open: boolean;
  customerId: string;
  kyc: CustomerKycDto;
  onClose: () => void;
}) {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const decide = useKycDecision(orgId);
  const refresh = useRefreshCustomer(orgId);
  const [formError, setFormError] = useState<string | null>(null);
  const form = useYupForm(kycDecisionSchema, {
    values: { decision: 'REJECTED', reason: '', version: kyc.version },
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
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title="Reject KYC"
      description="Say what is wrong so the team can collect the right documents."
      submitLabel="Reject KYC"
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit(async (values) => {
        setFormError(null);
        try {
          await decide.mutateAsync({ customerId, input: values });
          toast.success('KYC rejected');
          close();
        } catch (e) {
          if (isStaleWrite(e)) {
            setFormError(STALE_KYC);
            await refresh(customerId);
          } else if (e instanceof ApiError && e.details.length > 0) {
            const rest = applyServerFieldErrors(form, e.details);
            if (rest.length > 0) setFormError(rest.join(' '));
          } else {
            setFormError(errorText(e, 'Could not reject the KYC.'));
          }
        }
      })}
    >
      <TextareaField
        control={form.control}
        name="reason"
        label="Reason"
        required
        hint="e.g. “Name on the PAN card does not match”. Shown on the customer’s page."
      />
    </FormDialog>
  );
}

// ─── Full PAN reveal ─────────────────────────────────────────────────────────────

/**
 * Masked PAN with an audited "Show full PAN" (customer.kyc.view only).
 *
 * The full PAN lives only in this component's state: it is fetched with a mutation
 * (never a cached query), never written to React Query or logged, hidden again after
 * PAN_REVEAL_SECONDS or on "Hide", and gone when this unmounts. The parent keys this
 * component by customer and KYC version, so a changed PAN can never show a stale value.
 */
function PanValue({
  customerId,
  panMasked,
  canReveal,
}: {
  customerId: string;
  panMasked: string;
  canReveal: boolean;
}) {
  const { context } = useWorkspace();
  const reveal = useRevealPan(context.organization.id);
  const [confirming, setConfirming] = useState(false);
  const [pan, setPan] = useState<string | null>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  useFocusReturn(confirming, toggleRef);

  useEffect(() => {
    if (pan === null) return;
    const timer = setTimeout(() => {
      setPan(null);
    }, PAN_REVEAL_SECONDS * 1000);
    return () => {
      clearTimeout(timer);
    };
  }, [pan]);

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        {/* Announces the full PAN when it appears and the masked value when it hides. */}
        <span aria-live="polite" aria-atomic="true" className="font-mono text-[13px]">
          {pan ?? panMasked}
          {pan ? <span className="sr-only"> (full PAN, hidden again shortly)</span> : null}
        </span>
        {canReveal ? (
          <Button
            ref={toggleRef}
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              if (pan) setPan(null);
              else setConfirming(true);
            }}
          >
            {pan ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
            {pan ? 'Hide PAN' : 'Show full PAN'}
          </Button>
        ) : null}
      </div>
      {pan ? (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Timer aria-hidden className="size-3.5" />
          Hidden automatically after {PAN_REVEAL_SECONDS} seconds. This view was recorded in the
          audit log.
        </p>
      ) : null}
      {canReveal ? (
        <ConfirmationDialog
          open={confirming}
          onOpenChange={setConfirming}
          title="Show the full PAN?"
          description={
            <>
              <p>Viewing the full PAN is recorded in the audit log with your name and the time.</p>
              <p className="mt-2">
                It stays on screen for {PAN_REVEAL_SECONDS} seconds and is not saved on this device.
              </p>
            </>
          }
          confirmLabel="Show PAN"
          onConfirm={async () => {
            try {
              const result = await reveal.mutateAsync(customerId);
              if (result.pan) setPan(result.pan);
              else toast.info('No PAN is recorded for this customer.');
            } catch (e) {
              toast.error(errorText(e, 'Could not show the PAN.'));
              throw e;
            } finally {
              // Drop the finished mutation (and the PAN in its result) from React Query.
              reveal.reset();
            }
          }}
        />
      ) : null}
    </div>
  );
}

// ─── Card ────────────────────────────────────────────────────────────────────────

/** KYC section of the customer page: masked numbers, status, record/verify/reject. */
export function KycCard({
  customer,
  className,
}: {
  customer: CustomerDetailDto;
  className?: string;
}) {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const timeZone = context.settings.timeZone;
  const decide = useKycDecision(orgId);
  const refresh = useRefreshCustomer(orgId);
  const kyc = customer.kyc;
  const archived = customer.archivedAt !== null;
  const canEdit = useCan('customer.edit') && !archived;
  const canViewFull = useCan('customer.kyc.view');
  const hasNumber = Boolean(kyc && (kyc.panMasked || kyc.aadhaarMasked));
  const canDecide = useCan('customer.edit', 'customer.kyc.view') && !archived && hasNumber;

  const [editing, setEditing] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const recordRef = useRef<HTMLButtonElement>(null);
  const verifyRef = useRef<HTMLButtonElement>(null);
  const rejectRef = useRef<HTMLButtonElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  useFocusReturn(editing, recordRef, headingRef);
  useFocusReturn(verifying, verifyRef, headingRef);
  useFocusReturn(rejecting, rejectRef, headingRef);

  const actions = [
    canEdit ? (
      <Button
        key="record"
        ref={recordRef}
        variant="outline"
        size="sm"
        onClick={() => {
          setEditing(true);
        }}
      >
        <IdCard aria-hidden /> {kyc ? 'Update KYC' : 'Record KYC'}
      </Button>
    ) : null,
    canDecide && kyc?.status !== 'VERIFIED' ? (
      <Button
        key="verify"
        ref={verifyRef}
        size="sm"
        onClick={() => {
          setVerifying(true);
        }}
      >
        <BadgeCheck aria-hidden /> Verify
      </Button>
    ) : null,
    canDecide && kyc?.status !== 'REJECTED' ? (
      <Button
        key="reject"
        ref={rejectRef}
        variant="outline"
        size="sm"
        className="text-danger-text"
        onClick={() => {
          setRejecting(true);
        }}
      >
        <ShieldX aria-hidden /> Reject
      </Button>
    ) : null,
  ].filter(Boolean);

  return (
    <DetailCard
      title="KYC"
      description="Identity documents (PAN and Aadhaar)"
      className={className}
      headingRef={headingRef}
      footer={actions.length > 0 ? actions : undefined}
    >
      {kyc === null ? (
        <div className="space-y-2 text-[13px]">
          <KycStatusBadge status={null} />
          <p className="text-muted-foreground">
            No PAN or Aadhaar recorded yet.
            {canEdit ? ' Use “Record KYC” to add them.' : ''}
          </p>
        </div>
      ) : (
        <div className="space-y-4 text-[13px]">
          <dl className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-4 gap-y-3">
            <dt className="text-muted-foreground">Status</dt>
            <dd>
              <KycStatusBadge status={kyc.status} />
            </dd>
            <dt className="text-muted-foreground">PAN</dt>
            <dd className="min-w-0">
              {kyc.panMasked ? (
                <PanValue
                  key={`${customer.id}:${kyc.version}`}
                  customerId={customer.id}
                  panMasked={kyc.panMasked}
                  canReveal={canViewFull}
                />
              ) : (
                <span className="text-muted-foreground">Not recorded</span>
              )}
            </dd>
            <dt className="text-muted-foreground">Aadhaar</dt>
            <dd className="min-w-0 space-y-0.5">
              {kyc.aadhaarMasked ? (
                <span className="font-mono">{kyc.aadhaarMasked}</span>
              ) : (
                <span className="text-muted-foreground">Not recorded</span>
              )}
              <p className="flex items-center gap-1 text-xs text-muted-foreground">
                <Lock aria-hidden className="size-3" /> Only the last 4 digits are stored.
              </p>
            </dd>
          </dl>

          {kyc.status === 'VERIFIED' ? (
            <p className="rounded-md bg-success-soft px-3 py-2 text-success-text">
              Verified
              {kyc.verifiedBy ? ` by ${kyc.verifiedBy.name}` : ''}
              {kyc.verifiedAt ? ` on ${formatDate(kyc.verifiedAt, { timeZone })}` : ''}.
            </p>
          ) : kyc.status === 'REJECTED' ? (
            <div className="rounded-md bg-danger-soft px-3 py-2 text-danger-text">
              <p className="font-medium">
                Rejected
                {kyc.verifiedBy ? ` by ${kyc.verifiedBy.name}` : ''}
                {kyc.verifiedAt ? ` on ${formatDate(kyc.verifiedAt, { timeZone })}` : ''}
              </p>
              {kyc.rejectionReason ? (
                <p className="mt-0.5 break-words whitespace-pre-wrap">{kyc.rejectionReason}</p>
              ) : null}
            </div>
          ) : (
            <p className="text-muted-foreground">
              Waiting for verification by someone allowed to view identity documents.
            </p>
          )}

          <p className="text-xs text-muted-foreground">
            Last updated {formatDate(kyc.updatedAt, { timeZone, withTime: true })}
          </p>
        </div>
      )}

      {canEdit ? (
        <KycFormDialog
          open={editing}
          customerId={customer.id}
          kyc={kyc}
          onClose={() => {
            setEditing(false);
          }}
        />
      ) : null}
      {canDecide && kyc ? (
        <>
          <KycRejectDialog
            open={rejecting}
            customerId={customer.id}
            kyc={kyc}
            onClose={() => {
              setRejecting(false);
            }}
          />
          <ConfirmationDialog
            open={verifying}
            onOpenChange={setVerifying}
            title="Mark KYC as verified?"
            description="Confirm that you have checked the customer’s PAN and Aadhaar documents against the details recorded here."
            confirmLabel="Mark as verified"
            onConfirm={async () => {
              try {
                await decide.mutateAsync({
                  customerId: customer.id,
                  input: { decision: 'VERIFIED', version: kyc.version },
                });
                toast.success('KYC verified');
              } catch (e) {
                if (isStaleWrite(e) || isInvalidState(e)) {
                  // Show the latest state instead of retrying a decision on stale data.
                  toast.error(isStaleWrite(e) ? STALE_KYC : errorText(e, 'Could not verify.'));
                  await refresh(customer.id);
                  return;
                }
                toast.error(errorText(e, 'Could not verify the KYC.'));
                throw e;
              }
            }}
          />
        </>
      ) : null}
    </DetailCard>
  );
}
