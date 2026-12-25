'use client';

import { Loader2, MailCheck } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { registerSchema } from '@buildora/shared';
import { EmptyState } from '@/components/shared/states';
import { TextField } from '@/components/shared/form/form-fields';
import { applyServerFieldErrors, useYupForm } from '@/components/shared/form/use-yup-form';
import { Button } from '@/components/ui/button';
import { ApiError } from '@/lib/api-client';
import { useRegister } from './api';
import { AuthCard, FormMessage } from './auth-card';

export function RegisterForm({
  invitationToken,
  email,
}: {
  invitationToken?: string | undefined;
  email?: string | undefined;
}) {
  const register = useRegister();
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const form = useYupForm(registerSchema, {
    defaultValues: { fullName: '', email: email ?? '', password: '', invitationToken },
  });

  const onSubmit = form.handleSubmit(async (values) => {
    setError(null);
    try {
      await register.mutateAsync(values);
      setDone(true);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'VALIDATION_FAILED') {
        const rest = applyServerFieldErrors(form, e.details);
        if (rest.length > 0) setError(rest.join(' '));
      } else {
        setError(
          e instanceof ApiError ? e.message : 'We could not create your account. Please try again.',
        );
      }
    }
  });

  if (done) {
    return (
      <AuthCard title={invitationToken ? 'Account created' : 'Check your email'}>
        <EmptyState
          icon={MailCheck}
          className="py-4"
          title={invitationToken ? 'You can sign in now' : 'We sent you a link'}
          description={
            invitationToken
              ? 'Sign in to accept your invitation.'
              : 'Open the email we sent and click "Verify email" to finish. The link expires in 24 hours.'
          }
          action={
            <Button asChild variant="outline">
              <Link
                href={
                  invitationToken
                    ? `/login?next=${encodeURIComponent(`/invite/${invitationToken}`)}`
                    : '/login'
                }
              >
                Go to sign in
              </Link>
            </Button>
          }
        />
      </AuthCard>
    );
  }

  return (
    <AuthCard
      title="Create your account"
      description={
        invitationToken
          ? 'You were invited to Buildora. Create an account to join.'
          : 'Start your 14-day free trial. No card needed.'
      }
      footer={
        <>
          Already have an account?{' '}
          <Link href="/login" className="font-medium text-primary hover:underline">
            Sign in
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} noValidate className="grid gap-4">
        <TextField
          control={form.control}
          name="fullName"
          label="Full name"
          autoComplete="name"
          required
        />
        <TextField
          control={form.control}
          name="email"
          label="Work email"
          type="email"
          autoComplete="email"
          required
        />
        <TextField
          control={form.control}
          name="password"
          label="Password"
          type="password"
          autoComplete="new-password"
          required
          hint="At least 10 characters. A short sentence works well."
        />
        {error ? <FormMessage tone="error">{error}</FormMessage> : null}
        <Button type="submit" size="lg" disabled={form.formState.isSubmitting}>
          {form.formState.isSubmitting ? <Loader2 className="animate-spin" aria-hidden /> : null}
          Create account
        </Button>
      </form>
    </AuthCard>
  );
}
