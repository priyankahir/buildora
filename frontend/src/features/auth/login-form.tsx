'use client';

import { Loader2 } from 'lucide-react';
import type { Route } from 'next';
import Link from 'next/link';
import { useState } from 'react';
import { loginSchema } from '@buildora/shared';
import { TextField } from '@/components/shared/form/form-fields';
import { useYupForm } from '@/components/shared/form/use-yup-form';
import { Button } from '@/components/ui/button';
import { ApiError } from '@/lib/api-client';
import { useLogin } from './api';
import { AuthCard, FormMessage } from './auth-card';
import { useEnterWorkspace } from './use-enter-workspace';

export function LoginForm({ next, notice }: { next: Route | null; notice?: string | undefined }) {
  const login = useLogin();
  const enterWorkspace = useEnterWorkspace();
  const [error, setError] = useState<string | null>(null);
  const form = useYupForm(loginSchema, { defaultValues: { email: '', password: '' } });

  const onSubmit = form.handleSubmit(async (values) => {
    setError(null);
    try {
      const me = await login.mutateAsync(values);
      await enterWorkspace(me, next);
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
