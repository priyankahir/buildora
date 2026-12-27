'use client';

import { useState } from 'react';
import { Controller, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import {
  CRM_LABELS,
  MANUAL_LEAD_STATUSES,
  leadAssignSchema,
  leadStatusSchema,
  type LeadDto,
  type ManualLeadStatus,
} from '@buildora/shared';
import { FormDialog } from '@/components/shared/form/form-dialog';
import { TextareaField } from '@/components/shared/form/form-fields';
import { useYupForm } from '@/components/shared/form/use-yup-form';
import { Button } from '@/components/ui/button';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { cn } from '@/lib/utils';
import { useAssignableMembers, useAssignLead, useChangeLeadStatus } from './api';
import { LeadStatusBadge } from './badges';
import { applyFormError } from './errors';
import { NullableSelectField, type Option } from './fields';
import { useCrmAccess } from './permissions';

/** Reasons sales teams give most often; one click fills the field (it stays editable). */
export const COMMON_LOST_REASONS = [
  'Budget does not match',
  'Bought elsewhere',
  'Location not suitable',
  'Not reachable',
  'Not interested any more',
  'Loan not approved',
];

const asManual = (status: LeadDto['status']): ManualLeadStatus =>
  (MANUAL_LEAD_STATUSES as readonly string[]).includes(status)
    ? (status as ManualLeadStatus)
    : 'NEGOTIATION';

/** Move a lead along the pipeline. "Lost" needs a reason; "Won" only comes from a booking. */
export function ChangeStatusDialog({
  lead,
  open,
  onClose,
}: {
  lead: LeadDto;
  open: boolean;
  onClose: () => void;
}) {
  const { context } = useWorkspace();
  const change = useChangeLeadStatus(context.organization.id);
  const [formError, setFormError] = useState<string | null>(null);
  const form = useYupForm(leadStatusSchema, {
    values: {
      status: asManual(lead.status),
      lostReason: lead.lostReason ?? '',
      version: lead.version,
    },
    // After a conflict the latest lead is loaded: keep the user's choice.
    resetOptions: { keepDirtyValues: true },
  });
  const status = useWatch({ control: form.control, name: 'status' });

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
      title="Change status"
      description={`${lead.fullName} is now “${CRM_LABELS.leadStatus[lead.status]}”.`}
      submitLabel="Change status"
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit(async (values) => {
        setFormError(null);
        if (values.status === lead.status) {
          form.setError('status', { type: 'manual', message: 'Choose a different status' });
          return;
        }
        try {
          await change.mutateAsync({
            leadId: lead.id,
            input: { ...values, version: lead.version },
          });
          toast.success(`Status changed to ${CRM_LABELS.leadStatus[values.status]}`);
          close();
        } catch (e) {
          setFormError(applyFormError(form, e, 'Could not change the status.'));
        }
      })}
    >
      <Controller
        control={form.control}
        name="status"
        render={({ field, fieldState }) => (
          <fieldset
            className="grid gap-1.5"
            aria-describedby={fieldState.error ? 'lead-status-error' : undefined}
          >
            <legend className="mb-1.5 text-[13px] font-medium">New status</legend>
            {MANUAL_LEAD_STATUSES.map((s) => (
              <label
                key={s}
                className={cn(
                  'flex cursor-pointer items-center gap-2.5 rounded-md border px-3 py-2 text-[13px] transition-colors hover:bg-muted/50',
                  'has-checked:border-primary has-checked:bg-secondary has-focus-visible:ring-2 has-focus-visible:ring-ring',
                )}
              >
                <input
                  type="radio"
                  name={field.name}
                  value={s}
                  checked={field.value === s}
                  onChange={() => {
                    field.onChange(s);
                  }}
                  onBlur={field.onBlur}
                  className="size-4 accent-primary"
                />
                <span className="flex-1">{CRM_LABELS.leadStatus[s]}</span>
                {s === lead.status ? (
                  <span className="text-xs text-muted-foreground">Current</span>
                ) : null}
              </label>
            ))}
            {fieldState.error ? (
              <p id="lead-status-error" className="text-xs text-danger-text" aria-live="polite">
                {fieldState.error.message}
              </p>
            ) : null}
          </fieldset>
        )}
      />
      {status === 'LOST' ? (
        <div className="grid gap-2">
          <TextareaField
            control={form.control}
            name="lostReason"
            label="Why was it lost?"
            required
            rows={2}
            placeholder="e.g. Bought a flat in another project nearby"
          />
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Common reasons">
            {COMMON_LOST_REASONS.map((reason) => (
              <Button
                key={reason}
                type="button"
                size="xs"
                variant="outline"
                onClick={() => {
                  form.setValue('lostReason', reason, { shouldDirty: true, shouldValidate: true });
                }}
              >
                {reason}
              </Button>
            ))}
          </div>
        </div>
      ) : null}
      {status !== lead.status ? (
        <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          <LeadStatusBadge status={lead.status} /> <span aria-hidden>→</span>
          <span className="sr-only">to</span> <LeadStatusBadge status={status} />
        </p>
      ) : null}
    </FormDialog>
  );
}

/** Give the lead to someone in the team (only people who can see it are offered). */
export function AssignLeadDialog({
  lead,
  open,
  onClose,
}: {
  lead: LeadDto;
  open: boolean;
  onClose: () => void;
}) {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const access = useCrmAccess();
  const assign = useAssignLead(orgId);
  const members = useAssignableMembers(orgId, lead.project?.id ?? null, open);
  const [formError, setFormError] = useState<string | null>(null);
  const form = useYupForm(leadAssignSchema, {
    values: { memberId: lead.assignedTo?.id ?? null, version: lead.version },
    resetOptions: { keepDirtyValues: true },
  });
  const options: Option[] = (members.data ?? []).map((m) => ({
    value: m.id,
    label: m.id === access.memberId ? `${m.name} (you)` : m.name,
  }));
  if (lead.assignedTo && !options.some((o) => o.value === lead.assignedTo?.id)) {
    options.unshift({ value: lead.assignedTo.id, label: `${lead.assignedTo.name} (current)` });
  }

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
      title={lead.assignedTo ? 'Reassign lead' : 'Assign lead'}
      description={`Who works with ${lead.fullName}${lead.project ? ` (${lead.project.name})` : ''}?`}
      submitLabel="Save"
      isSubmitting={form.formState.isSubmitting}
      formError={formError ?? (members.isError ? 'Could not load the team. Try again.' : null)}
      onSubmit={form.handleSubmit(async (values) => {
        setFormError(null);
        if ((values.memberId ?? null) === (lead.assignedTo?.id ?? null)) {
          close();
          return;
        }
        try {
          await assign.mutateAsync({
            leadId: lead.id,
            input: { memberId: values.memberId ?? null, version: lead.version },
          });
          const name = options.find((o) => o.value === values.memberId)?.label;
          toast.success(
            values.memberId ? `Lead assigned to ${name ?? 'the member'}` : 'Lead unassigned',
          );
          close();
        } catch (e) {
          setFormError(applyFormError(form, e, 'Could not assign the lead.'));
        }
      })}
    >
      <NullableSelectField
        control={form.control}
        name="memberId"
        label="Assigned to"
        options={options}
        noneLabel="Nobody (unassigned)"
        disabled={members.isPending}
        hint="Only active members who can see this lead’s project are listed."
      />
    </FormDialog>
  );
}
