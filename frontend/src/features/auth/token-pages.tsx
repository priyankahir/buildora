'use client';

import { CheckCircle2, Loader2, MailCheck } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { emailOnlySchema, resetPasswordSchema } from '@buildora/shared';
import { EmptyState } from '@/components/shared/states';
import { TextField } from '@/components/shared/form/form-fields';
import { useYupForm } from '@/components/shared/form/use-yup-form';
import { Button } from '@/components/ui/button';
import { ApiError } from '@/lib/api-client';
import { useForgotPassword, useResetPassword, useVerifyEmail } from './api';
import { AuthCard, FormMessage } from './auth-card';

const INVALID_LINK = 'This link is invalid or has expired. Request a new one.';

/**
 * Verification needs a button press (POST), not an automatic request on page load:
 * mail scanners that pre-open links can then never verify an address by accident.
 */
export function VerifyEmailPanel({ token }: { token: string | null }) {
  const verify = useVerifyEmail();
  if (!token) {
    return (
      <AuthCard title="Verify your email">
        <FormMessage tone="error">{INVALID_LINK}</FormMessage>
      </AuthCard>
    );
  }
  if (verify.isSuccess) {
    return (
      <AuthCard title="Email verified">
        <EmptyState
          icon={CheckCircle2}
          className="py-4"
          title="You're all set"
          description="Your email address is confirmed."
          action={
            <Button asChild>
              <Link href="/select-organization">Continue</Link>
            </Button>
          }
        />
      </AuthCard>
    );
  }
  return (
    <AuthCard
      title="Verify your email"
      description="Confirm that this email address belongs to you."
    >
      <div className="grid gap-4">
        {verify.isError ? <FormMessage tone="error">{INVALID_LINK}</FormMessage> : null}
        <Button size="lg" disabled={verify.isPending} onClick={() => verify.mutate(token)}>
          {verify.isPending ? <Loader2 className="animate-spin" aria-hidden /> : null}
          Verify my email
        </Button>
      </div>
    </AuthCard>
  );
}

export function ForgotPasswordForm() {
  const forgot = useForgotPassword();
  const form = useYupForm(emailOnlySchema, { defaultValues: { email: '' } });
  if (forgot.isSuccess) {
    return (
      <AuthCard title="Check your email">
        <EmptyState
          icon={MailCheck}
          className="py-4"
          title="If an account exists, we sent a link"
          description="The reset link expires in 30 minutes."
          action={
            <Button asChild variant="outline">
              <Link href="/login">Back to sign in</Link>
            </Button>
          }
        />
      </AuthCard>
    );
  }
  return (
    <AuthCard
      title="Reset your password"
      description="Enter your email and we will send you a reset link."
      footer={
        <Link href="/login" className="text-primary hover:underline">
          Back to sign in
        </Link>
      }
    >
      <form
        noValidate
        className="grid gap-4"
        onSubmit={form.handleSubmit(async ({ email }) => {
          await forgot.mutateAsync(email).catch(() => undefined);
        })}
      >
        <TextField
          control={form.control}
          name="email"
          label="Email"
          type="email"
          autoComplete="email"
          required
        />
        {forgot.isError ? (
          <FormMessage tone="error">Please try again in a few minutes.</FormMessage>
        ) : null}
        <Button type="submit" size="lg" disabled={form.formState.isSubmitting}>
          {form.formState.isSubmitting ? <Loader2 className="animate-spin" aria-hidden /> : null}
          Send reset link
        </Button>
      </form>
    </AuthCard>
  );
}

export function ResetPasswordForm({ token }: { token: string | null }) {
  const reset = useResetPassword();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const form = useYupForm(resetPasswordSchema, {
    defaultValues: { token: token ?? '', password: '' },
  });
  if (!token) {
    return (
      <AuthCard title="Reset your password">
        <FormMessage tone="error">{INVALID_LINK}</FormMessage>
      </AuthCard>
    );
  }
  return (
    <AuthCard title="Choose a new password" description="You will be signed out of all devices.">
      <form
        noValidate
        className="grid gap-4"
        onSubmit={form.handleSubmit(async (values) => {
          setError(null);
          try {
            await reset.mutateAsync(values);
            router.replace('/login?notice=password-reset');
          } catch (e) {
            setError(
              e instanceof ApiError && e.code === 'INVALID_OR_EXPIRED_LINK'
                ? INVALID_LINK
                : 'Please try again.',
            );
          }
        })}
      >
        <TextField
          control={form.control}
          name="password"
          label="New password"
          type="password"
          autoComplete="new-password"
          required
          hint="At least 10 characters."
        />
        {error ? <FormMessage tone="error">{error}</FormMessage> : null}
        <Button type="submit" size="lg" disabled={form.formState.isSubmitting}>
          {form.formState.isSubmitting ? <Loader2 className="animate-spin" aria-hidden /> : null}
          Set new password
        </Button>
      </form>
    </AuthCard>
  );
}
