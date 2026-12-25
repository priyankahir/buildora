import Link from 'next/link';
import type { ReactNode } from 'react';
import { BuildoraMark } from '@/components/layout/brand';

/** Centered card used by every sign-in screen. */
export function AuthCard({
  title,
  description,
  children,
  footer,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-4 py-10">
      <Link
        href="/login"
        className="mb-6 flex items-center gap-2 text-lg font-semibold tracking-tight"
      >
        <BuildoraMark className="size-8" />
        Buildora
      </Link>
      <div className="w-full max-w-sm rounded-lg border bg-card p-6">
        <h1 className="text-lg font-semibold">{title}</h1>
        {description ? <p className="mt-1 text-muted-foreground">{description}</p> : null}
        <div className="mt-5">{children}</div>
      </div>
      {footer ? (
        <div className="mt-4 text-center text-[13px] text-muted-foreground">{footer}</div>
      ) : null}
    </main>
  );
}

/** Form-level message box (errors and confirmations). */
export function FormMessage({
  tone,
  children,
}: {
  tone: 'error' | 'success';
  children: ReactNode;
}) {
  return (
    <p
      role={tone === 'error' ? 'alert' : 'status'}
      className={
        tone === 'error'
          ? 'rounded-md bg-danger-soft px-3 py-2 text-[13px] text-danger-text'
          : 'rounded-md bg-success-soft px-3 py-2 text-[13px] text-success-text'
      }
    >
      {children}
    </p>
  );
}
