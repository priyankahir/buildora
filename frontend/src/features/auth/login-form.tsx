'use client';

import { Loader2 } from 'lucide-react';
import type { Route } from 'next';
import Link from 'next/link';
import { useState } from 'react';
import {
  loginSchema,
  mfaConfirmSchema,
  mfaRecoveryStepSchema,
  type MfaVerifyInput,
} from '@buildora/shared';
import { TextField } from '@/components/shared/form/form-fields';
import { useYupForm } from '@/components/shared/form/use-yup-form';
import { Button } from '@/components/ui/button';
import { ApiError } from '@/lib/api-client';
import { isMfaRequired, useLogin, useVerifyMfa } from './api';
import { AuthCard, FormMessage } from './auth-card';
import { useEnterWorkspace } from './use-enter-workspace';

function CodeForm({ onVerify }: { onVerify: (input: MfaVerifyInput) => Promise<boolean> }) {
  const form = useYupForm(mfaConfirmSchema, { defaultValues: { code: '' } });
  return (
    <form
      id="mfa-form"
      noValidate
      onSubmit={form.handleSubmit(async ({ code }) => {
        if (!(await onVerify({ code }))) form.reset({ code: '' });
      })}
    >
      <TextField
        control={form.control}
        name="code"
        label="6-digit code"
        inputMode="numeric"
        autoComplete="one-time-code"
        required
      />
    </form>
  );
}

function RecoveryForm({ onVerify }: { onVerify: (input: MfaVerifyInput) => Promise<boolean> }) {
  const form = useYupForm(mfaRecoveryStepSchema, { defaultValues: { recoveryCode: '' } });
  return (
    <form
      id="mfa-form"
      noValidate
      onSubmit={form.handleSubmit(async ({ recoveryCode }) => {
        if (!(await onVerify({ recoveryCode }))) form.reset({ recoveryCode: '' });
      })}
    >
      <TextField
        control={form.control}
        name="recoveryCode"
        label="Recovery code"
        autoComplete="off"
        placeholder="abcde-12345"
        required
      />
    </form>
  );
}

/** Second step: a code from the authenticator app, or one recovery code. */
function MfaStep({ next, onRestart }: { next: Route | null; onRestart: (msg: string) => void }) {
  const verify = useVerifyMfa();
  const enterWorkspace = useEnterWorkspace();
  const [useRecovery, setUseRecovery] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Returns false when the code was wrong (the form clears its input). */
  const onVerify = async (input: MfaVerifyInput): Promise<boolean> => {
    setError(null);
    try {
      const me = await verify.mutateAsync(input);
      await enterWorkspace(me, next);
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.code === 'MFA_CHALLENGE_EXPIRED') {
        onRestart('Your sign-in expired or had too many wrong codes. Please sign in again.');
        return true;
      }
      setError(
        e instanceof ApiError && e.code === 'INVALID_MFA_CODE'
          ? 'That code is not valid. Try again.'
          : e instanceof ApiError && e.code === 'RATE_LIMITED'
            ? 'Too many attempts. Please wait a few minutes and try again.'
            : 'We could not verify the code. Please try again.',
      );
      return false;
    }
  };

  return (
    <AuthCard
      title="Two-factor authentication"
      description={
        useRecovery
          ? 'Enter one of your recovery codes.'
          : 'Enter the 6-digit code from your authenticator app.'
      }
      footer={
        <button
          type="button"
          className="font-medium text-primary hover:underline"
          onClick={() => onRestart('')}
        >
          Back to sign in
        </button>
      }
    >
      <div className="grid gap-4">
        {useRecovery ? <RecoveryForm onVerify={onVerify} /> : <CodeForm onVerify={onVerify} />}
        {error ? <FormMessage tone="error">{error}</FormMessage> : null}
        <Button type="submit" form="mfa-form" size="lg" disabled={verify.isPending}>
          {verify.isPending ? <Loader2 className="animate-spin" aria-hidden /> : null}
          Verify
        </Button>
        <button
          type="button"
          className="text-[13px] text-primary hover:underline"
          onClick={() => {
            setUseRecovery((v) => !v);
            setError(null);
          }}
        >
          {useRecovery
            ? 'Use your authenticator app instead'
            : 'Lost your phone? Use a recovery code'}
        </button>
      </div>
    </AuthCard>
  );
}

export function LoginForm({ next, notice }: { next: Route | null; notice?: string | undefined }) {
  const login = useLogin();
  const enterWorkspace = useEnterWorkspace();
  const [error, setError] = useState<string | null>(null);
  const [step, setStep] = useState<'password' | 'mfa'>('password');
  const form = useYupForm(loginSchema, { defaultValues: { email: '', password: '' } });

  const onSubmit = form.handleSubmit(async (values) => {
    setError(null);
    try {
      const result = await login.mutateAsync(values);
      form.setValue('password', '');
      if (isMfaRequired(result)) {
        setStep('mfa');
        return;
      }
      await enterWorkspace(result, next);
    } catch (e) {
      setError(
        e instanceof ApiError && e.code === 'RATE_LIMITED'
          ? 'Too many attempts. Please wait a few minutes and try again.'
          : e instanceof ApiError && e.status === 401
            ? 'Invalid email or password.'
            : 'We could not sign you in. Please try again.',
      );
      form.setValue('password', '');
    }
  });

  if (step === 'mfa') {
    return (
      <MfaStep
        next={next}
        onRestart={(message) => {
          setStep('password');
          setError(message || null);
        }}
      />
    );
  }

  return (
    <AuthCard
      title="Sign in"
      description="Welcome back to Buildora."
      footer={
        <>
          New to Buildora?{' '}
          <Link href="/register" className="font-medium text-primary hover:underline">
            Create an account
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} noValidate className="grid gap-4">
        {notice ? <FormMessage tone="success">{notice}</FormMessage> : null}
        <TextField
          control={form.control}
          name="email"
          label="Email"
          type="email"
          autoComplete="email"
          required
        />
        <TextField
          control={form.control}
          name="password"
          label="Password"
          type="password"
          autoComplete="current-password"
          required
        />
        <div className="-mt-2 text-right">
          <Link href="/forgot-password" className="text-[13px] text-primary hover:underline">
            Forgot password?
          </Link>
        </div>
        {error ? <FormMessage tone="error">{error}</FormMessage> : null}
        <Button type="submit" size="lg" disabled={form.formState.isSubmitting}>
          {form.formState.isSubmitting ? <Loader2 className="animate-spin" aria-hidden /> : null}
          Sign in
        </Button>
      </form>
    </AuthCard>
  );
}
