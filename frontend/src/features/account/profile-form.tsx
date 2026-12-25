'use client';

import { Loader2 } from 'lucide-react';
import { useId, useState } from 'react';
import { toast } from 'sonner';
import { updateProfileSchema, type MeDto } from '@buildora/shared';
import { FieldShell, TextField } from '@/components/shared/form/form-fields';
import { applyServerFieldErrors, useYupForm } from '@/components/shared/form/use-yup-form';
import { StatusBadge } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useUpdateProfile } from '@/features/auth/api';
import { ApiError } from '@/lib/api-client';
import { SettingsCard } from './settings-card';

const formValues = (me: MeDto) => ({ fullName: me.fullName, phone: me.phone ?? '' });

/** Profile → Personal details: name and phone are editable, email is read-only. */
export function ProfileForm({ me }: { me: MeDto }) {
  const update = useUpdateProfile();
  const emailId = useId();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useYupForm(updateProfileSchema, { defaultValues: formValues(me) });
  const { isDirty, isSubmitting } = form.formState;

  return (
    <SettingsCard
      title="Personal details"
      description="Your name appears to colleagues in every workspace you belong to."
    >
      <form
        noValidate
        aria-label="Personal details"
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={form.handleSubmit(async (values) => {
          setFormError(null);
          try {
            const saved = await update.mutateAsync(values);
            form.reset(formValues(saved));
            toast.success('Profile saved');
          } catch (e) {
            if (e instanceof ApiError && e.details.length > 0) {
              const rest = applyServerFieldErrors(form, e.details);
              if (rest.length > 0) setFormError(rest.join(' '));
            } else {
              setFormError(e instanceof ApiError ? e.message : 'Could not save your profile.');
            }
          }
        })}
      >
        <TextField
          control={form.control}
          name="fullName"
          label="Full name"
          autoComplete="name"
          required
          className="sm:col-span-2"
        />
        <FieldShell
          id={emailId}
          label="Email"
          hint="Your sign-in email. It can’t be changed here."
          className="min-w-0"
        >
          <div className="flex min-w-0 items-center gap-2">
            <Input
              id={emailId}
              type="email"
              value={me.email}
              readOnly
              aria-readonly
              aria-describedby={`${emailId}-hint`}
              className="min-w-0 flex-1 bg-muted/50 text-muted-foreground"
            />
            {me.emailVerified ? (
              <StatusBadge status="VERIFIED" tone="success" label="Verified" />
            ) : (
              <StatusBadge status="UNVERIFIED" tone="warning" label="Not verified" />
            )}
          </div>
        </FieldShell>
        <TextField
          control={form.control}
          name="phone"
          label="Phone"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          placeholder="+91 98765 43210"
          hint="Optional. Digits, spaces or dashes, with an optional leading +."
          className="min-w-0"
        />
        {formError ? (
          <p role="alert" className="text-[13px] text-danger-text sm:col-span-2">
            {formError}
          </p>
        ) : null}
        <div className="flex flex-col-reverse gap-2 sm:col-span-2 sm:flex-row sm:justify-end">
          <Button
            type="button"
            variant="outline"
            disabled={!isDirty || isSubmitting}
            onClick={() => {
              setFormError(null);
              form.reset(formValues(me));
            }}
          >
            Cancel
          </Button>
          <Button type="submit" disabled={!isDirty || isSubmitting}>
            {isSubmitting ? <Loader2 className="animate-spin" aria-hidden /> : null}
            Save changes
          </Button>
        </div>
      </form>
    </SettingsCard>
  );
}
