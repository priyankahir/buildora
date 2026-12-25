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
    <main className="flex min-h-dvh flex-col items-center justify-center px-4 py-10 sm:py-16">
      <Link
        href="/login"
        className="mb-6 flex items-center gap-2.5 rounded-md text-lg font-semibold tracking-tight outline-none focus-visible:ring-2 focus-visible:ring-ring sm:mb-8"
      >
        <BuildoraMark className="size-8" />
        Buildora
      </Link>
      <div className="w-full max-w-md rounded-lg border bg-card p-5 sm:p-8">
        <h1 className="text-xl leading-tight font-semibold">{title}</h1>
        {description ? <p className="mt-1.5 text-muted-foreground">{description}</p> : null}
        <div className="mt-6">{children}</div>
      </div>
      {footer ? (
        <div className="mt-6 max-w-md text-center text-[13px] text-muted-foreground">{footer}</div>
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
