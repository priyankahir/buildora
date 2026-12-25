'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { createOrganizationSchema } from '@buildora/shared';
import { workspaceHref } from '@/components/layout/navigation';
import { FormDialog } from '@/components/shared/form/form-dialog';
import { TextField } from '@/components/shared/form/form-fields';
import { applyServerFieldErrors, useYupForm } from '@/components/shared/form/use-yup-form';
import { ApiError } from '@/lib/api-client';
import { useCreateOrganization } from './api';

/** Lowercase, hyphenated web address from a company name ("Sunrise Builders" → "sunrise-builders"). */
function slugify(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50);
}

export function CreateOrganizationDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const create = useCreateOrganization();
  const router = useRouter();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useYupForm(createOrganizationSchema, {
    defaultValues: { name: '', slug: '', legalName: '', gstin: '', pan: '' },
  });

  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) {
          form.reset();
          setFormError(null);
        }
      }}
      title="Create organization"
      description="Your company's private workspace. You can add details later."
      submitLabel="Create organization"
      isSubmitting={form.formState.isSubmitting}
      formError={formError}
      onSubmit={form.handleSubmit(async (values) => {
        setFormError(null);
        try {
          const org = await create.mutateAsync(values);
          router.push(workspaceHref(org.slug, '/dashboard'));
        } catch (e) {
          if (e instanceof ApiError && (e.code === 'VALIDATION_FAILED' || e.code === 'CONFLICT')) {
            const rest = applyServerFieldErrors(form, e.details);
            if (rest.length > 0 || e.details.length === 0)
              setFormError(rest.join(' ') || e.message);
          } else {
            setFormError(
              e instanceof ApiError
                ? e.message
                : 'Could not create the organization. Please try again.',
            );
          }
        }
      })}
    >
      <TextField
        control={form.control}
        name="name"
        label="Company name"
        required
        placeholder="Sunrise Builders"
      />
      <div
        onFocus={() => {
          if (!form.getValues('slug')) form.setValue('slug', slugify(form.getValues('name')));
        }}
      >
        <TextField
          control={form.control}
          name="slug"
          label="Workspace address"
          required
          hint="Used in links: buildora.app/o/your-address"
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField control={form.control} name="gstin" label="GSTIN (optional)" />
        <TextField control={form.control} name="pan" label="PAN (optional)" />
      </div>
    </FormDialog>
  );
}
