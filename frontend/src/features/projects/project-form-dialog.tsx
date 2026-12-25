'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import {
  LABELS,
  PROJECT_STATUSES,
  PROJECT_TYPES,
  projectInputSchema,
  type ProjectDto,
} from '@buildora/shared';
import { FormDialog } from '@/components/shared/form/form-dialog';
import { SelectField, TextareaField, TextField } from '@/components/shared/form/form-fields';
import { applyServerFieldErrors, useYupForm } from '@/components/shared/form/use-yup-form';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { ApiError } from '@/lib/api-client';
import { useCreateProject, useUpdateProject } from './api';

const typeOptions = PROJECT_TYPES.map((v) => ({ value: v, label: LABELS.projectType[v] }));
const statusOptions = PROJECT_STATUSES.map((v) => ({ value: v, label: LABELS.projectStatus[v] }));

/** Create a project (project = null) or edit one. */
export function ProjectFormDialog({
  open,
  project,
  onClose,
  onCreated,
}: {
  open: boolean;
  project: ProjectDto | null;
  onClose: () => void;
  onCreated?: (project: ProjectDto) => void;
}) {
  const { context } = useWorkspace();
  const orgId = context.organization.id;
  const create = useCreateProject(orgId);
  const update = useUpdateProject(orgId);
  const [formError, setFormError] = useState<string | null>(null);
  const form = useYupForm(projectInputSchema, {
    values: {
      name: project?.name ?? '',
      code: project?.code ?? '',
      projectType: project?.projectType ?? 'RESIDENTIAL',
      status: project?.status ?? 'PLANNING',
      addressLine: project?.addressLine ?? null,
      city: project?.city ?? null,
      state: project?.state ?? null,
      pincode: project?.pincode ?? null,
      reraNumber: project?.reraNumber ?? null,
      launchDate: project?.launchDate ?? null,
      expectedCompletionDate: project?.expectedCompletionDate ?? null,
      description: project?.description ?? null,
    },
  });

  return (
    <FormDialog
      open={open}
      size="lg"
      onOpenChange={(next) => {
        if (!next) {
          onClose();
          setFormError(null);
          form.reset();
        }
      }}
      title={project ? `Edit ${project.name}` : 'New project'}
      description={
        project ? undefined : 'Add the basics now. You can add buildings and units right after.'
      }
      submitLabel={project ? 'Save changes' : 'Create project'}
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit(async (values) => {
        setFormError(null);
        try {
          if (project) {
            await update.mutateAsync({
              projectId: project.id,
              input: { ...values, version: project.version },
            });
            toast.success('Project saved');
          } else {
            const created = await create.mutateAsync(values);
            toast.success(`Project "${created.name}" created`);
            onCreated?.(created);
          }
          onClose();
          form.reset();
        } catch (e) {
          if (e instanceof ApiError && e.details.length > 0) {
            const rest = applyServerFieldErrors(form, e.details);
            if (rest.length > 0) setFormError(rest.join(' '));
          } else {
            setFormError(e instanceof ApiError ? e.message : 'Could not save the project.');
          }
        }
      })}
    >
      <div className="grid gap-4 sm:grid-cols-[1fr_10rem]">
        <TextField control={form.control} name="name" label="Project name" required />
        <TextField
          control={form.control}
          name="code"
          label="Short code"
          required
          hint="e.g. SKY, PARK-2"
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          control={form.control}
          name="projectType"
          label="Type"
          options={typeOptions}
          required
        />
        <SelectField
          control={form.control}
          name="status"
          label="Stage"
          options={statusOptions}
          required
        />
      </div>
      <TextField control={form.control} name="addressLine" label="Address" />
      <div className="grid gap-4 sm:grid-cols-3">
        <TextField control={form.control} name="city" label="City" />
        <TextField control={form.control} name="state" label="State" />
        <TextField control={form.control} name="pincode" label="PIN code" inputMode="numeric" />
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <TextField control={form.control} name="reraNumber" label="RERA registration no." />
        <TextField
          control={form.control}
          name="launchDate"
          label="Launch date"
          placeholder="YYYY-MM-DD"
        />
        <TextField
          control={form.control}
          name="expectedCompletionDate"
          label="Expected completion"
          placeholder="YYYY-MM-DD"
        />
      </div>
      <TextareaField control={form.control} name="description" label="Description" />
    </FormDialog>
  );
}
