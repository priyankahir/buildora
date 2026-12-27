'use client';

import { useState } from 'react';
import { useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import {
  LABELS,
  UNIT_TYPES,
  leadInputSchema,
  type LeadDto,
  type LeadInput,
  type PermissionKey,
} from '@buildora/shared';
import { FormDialog } from '@/components/shared/form/form-dialog';
import { TextareaField, TextField } from '@/components/shared/form/form-fields';
import { useYupForm } from '@/components/shared/form/use-yup-form';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { formatMoney } from '@/lib/format';
import {
  useAssignableMembers,
  useCreateLead,
  useDuplicateCheck,
  useLeadSources,
  useUpdateLead,
} from './api';
import { DuplicateWarning } from './duplicate-warning';
import { applyFormError } from './errors';
import { CrmProjectField, NullableSelectField, type Option } from './fields';
import { useCrmAccess } from './permissions';

const unitTypeOptions: Option[] = UNIT_TYPES.map((t) => ({ value: t, label: LABELS.unitType[t] }));

/** "45,00,000" → "≈ ₹45,00,000.00" under a budget field, so lakh/crore typos stand out. */
function budgetHint(value: string | null | undefined): string | undefined {
  const cleaned = (value ?? '').replace(/,/g, '').trim();
  return /^\d{1,16}(\.\d{1,2})?$/.test(cleaned) ? `= ${formatMoney(cleaned)}` : undefined;
}

function initialValues(lead: LeadDto | null): LeadInput {
  return {
    fullName: lead?.fullName ?? '',
    phone: lead?.phone ?? '',
    email: lead?.email ?? null,
    city: lead?.city ?? null,
    sourceId: lead?.source?.id ?? null,
    projectId: lead?.project?.id ?? null,
    preferredUnitType: lead?.preferredUnitType ?? null,
    preferredConfiguration: lead?.preferredConfiguration ?? null,
    budgetMin: lead?.budgetMin ?? null,
    budgetMax: lead?.budgetMax ?? null,
    notes: lead?.notes ?? null,
    assignedMemberId: null,
  };
}

/**
 * Create a lead (lead = null) or edit one. While a phone number or email is typed, a
 * live check lists people who may already be leads or customers — it never blocks saving.
 */
export function LeadFormDialog({
  open,
  lead,
  onClose,
  onCreated,
}: {
  open: boolean;
  lead: LeadDto | null;
  onClose: () => void;
  onCreated?: (lead: LeadDto) => void;
}) {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const access = useCrmAccess();
  const create = useCreateLead(orgId);
  const update = useUpdateLead(orgId);
  const sources = useLeadSources(orgId);
  const [formError, setFormError] = useState<string | null>(null);
  const editing = lead !== null;
  const permission: PermissionKey = editing ? 'crm.lead.edit' : 'crm.lead.create';
  // Leads without a project are for members with organization-wide CRM access.
  const mayLeaveProjectEmpty = access.orgWide(permission);
  const canListProjects = access.anywhere('project.view');

  const form = useYupForm(leadInputSchema, {
    values: initialValues(lead),
    // After a conflict the latest lead is loaded: keep what the user already changed.
    resetOptions: { keepDirtyValues: true },
  });
  const [phone, email, projectId, budgetMin, budgetMax] = useWatch({
    control: form.control,
    name: ['phone', 'email', 'projectId', 'budgetMin', 'budgetMax'],
  });

  const contactChanged = !lead || phone !== lead.phone || (email ?? '') !== (lead.email ?? '');
  const duplicates = useDuplicateCheck(
    orgId,
    { phone, email },
    { ...(lead ? { excludeLeadId: lead.id } : {}), enabled: open && contactChanged },
  );

  const canAssign = !editing && access.inProject(projectId, 'crm.lead.assign');
  const members = useAssignableMembers(orgId, projectId ?? null, open && canAssign);
  const memberOptions: Option[] = (members.data ?? [])
    .filter((m) => m.id !== access.memberId)
    .map((m) => ({ value: m.id, label: m.name }));

  const sourceOptions: Option[] = (sources.data ?? [])
    .filter((s) => s.isActive || s.id === lead?.source?.id)
    .map((s) => ({ value: s.id, label: s.isActive ? s.name : `${s.name} (inactive)` }));

  const close = () => {
    onClose();
    setFormError(null);
    form.reset(initialValues(lead));
  };

  return (
    <FormDialog
      open={open}
      size="lg"
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title={lead ? `Edit ${lead.fullName}` : 'New lead'}
      description={
        lead
          ? undefined
          : 'Name and phone number are enough to start. Add the rest when you know it.'
      }
      submitLabel={lead ? 'Save changes' : 'Create lead'}
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit(async (values) => {
        setFormError(null);
        if (!values.projectId && !mayLeaveProjectEmpty) {
          form.setError('projectId', { type: 'manual', message: 'Choose a project' });
          return;
        }
        try {
          if (lead) {
            const { assignedMemberId: _unused, ...fields } = values;
            void _unused;
            await update.mutateAsync({
              leadId: lead.id,
              input: { ...fields, version: lead.version },
            });
            toast.success('Lead saved');
          } else {
            const created = await create.mutateAsync(values);
            toast.success(`Lead "${created.fullName}" created`);
            onCreated?.(created);
          }
          close();
        } catch (e) {
          setFormError(applyFormError(form, e, 'Could not save the lead.'));
        }
      })}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          control={form.control}
          name="fullName"
          label="Full name"
          required
          autoComplete="off"
        />
        <TextField
          control={form.control}
          name="phone"
          label="Phone"
          type="tel"
          inputMode="tel"
          required
          autoComplete="off"
          hint="e.g. 98123 45678 or +971 50 123 4567"
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          control={form.control}
          name="email"
          label="Email"
          type="email"
          inputMode="email"
          autoComplete="off"
        />
        <TextField control={form.control} name="city" label="City" />
      </div>

      <DuplicateWarning matches={duplicates.data} />

      <div className="grid gap-4 sm:grid-cols-2">
        {canListProjects ? (
          <CrmProjectField
            control={form.control}
            name="projectId"
            label="Interested in project"
            permission={permission}
            current={lead?.project}
            required={!mayLeaveProjectEmpty}
            noneLabel={mayLeaveProjectEmpty ? 'No project yet' : undefined}
          />
        ) : null}
        <NullableSelectField
          control={form.control}
          name="sourceId"
          label="Source"
          options={sourceOptions}
          noneLabel="Not known"
          disabled={sources.isPending}
          hint={sources.isError ? 'Could not load lead sources.' : undefined}
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <NullableSelectField
          control={form.control}
          name="preferredUnitType"
          label="Looking for"
          options={unitTypeOptions}
          noneLabel="Any type"
        />
        <TextField
          control={form.control}
          name="preferredConfiguration"
          label="Configuration"
          hint="e.g. 2BHK, 3BHK + study"
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          control={form.control}
          name="budgetMin"
          label="Budget from (₹)"
          inputMode="decimal"
          hint={budgetHint(budgetMin)}
        />
        <TextField
          control={form.control}
          name="budgetMax"
          label="Budget up to (₹)"
          inputMode="decimal"
          hint={budgetHint(budgetMax)}
        />
      </div>
      {canAssign ? (
        <NullableSelectField
          control={form.control}
          name="assignedMemberId"
          label="Assign to"
          options={memberOptions}
          noneLabel="Me"
          disabled={members.isPending}
          hint={
            members.isError
              ? 'Could not load the team. The lead will be assigned to you.'
              : 'Only people who can see leads of this project are listed.'
          }
        />
      ) : null}
      <TextareaField
        control={form.control}
        name="notes"
        label="Notes"
        placeholder="Requirements, family size, preferred floor, loan status…"
      />
    </FormDialog>
  );
}
