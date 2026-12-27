'use client';

import { AlertTriangle, ExternalLink } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { DuplicateCustomerMatchDto } from '@buildora/shared';
import { workspaceHref } from '@/components/layout/navigation';
import { useCan, useWorkspace } from '@/features/workspace/workspace-context';
import { cn } from '@/lib/utils';
import { useCustomerDuplicates } from './api';

/** The value, once it has stopped changing for `delayMs`. */
export function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => {
      setSettled(value);
    }, delayMs);
    return () => {
      clearTimeout(timer);
    };
  }, [value, delayMs]);
  return settled;
}

function matchedOnText(matchedOn: DuplicateCustomerMatchDto['matchedOn']): string {
  if (matchedOn.includes('phone') && matchedOn.includes('email')) return 'phone and email';
  return matchedOn.includes('email') ? 'email' : 'phone';
}

/**
 * Non-blocking "this customer may already exist" notice for customer forms. Checks
 * `GET /customers/duplicates` a moment after the phone or email stops changing and links
 * to each match (in a new tab, so the form being filled in is not lost). Hidden for
 * members without customer.view (the check would be refused).
 */
export function CustomerDuplicateWarning({
  phone,
  email,
  excludeCustomerId,
  className,
}: {
  phone: string | null | undefined;
  email: string | null | undefined;
  /** The customer being edited, so it does not match itself. */
  excludeCustomerId?: string;
  className?: string;
}) {
  const { context } = useWorkspace();
  const canView = useCan('customer.view');
  const settledPhone = useDebouncedValue(phone?.trim() ?? '', 400);
  const settledEmail = useDebouncedValue(email?.trim() ?? '', 400);
  const duplicates = useCustomerDuplicates(
    context.organization.id,
    { phone: settledPhone, email: settledEmail, excludeCustomerId },
    canView,
  );
  const matches = duplicates.data ?? [];
  const slug = context.organization.slug;

  // The live region stays mounted (empty = no height) so screen readers announce the
  // warning when it appears; `className` styles the visible notice (e.g. its margin).
  return (
    <div role="status">
      {matches.length > 0 ? (
        <div
          className={cn(
            'rounded-md border border-warning/40 bg-warning-soft px-3 py-2.5 text-[13px] text-warning-text',
            className,
          )}
        >
          <p className="flex items-start gap-2 font-medium">
            <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" />
            {matches.length === 1
              ? 'A customer with this phone number or email already exists.'
              : `${matches.length} customers with this phone number or email already exist.`}
          </p>
          <ul className="mt-1.5 space-y-1 pl-6">
            {matches.map((m) => (
              <li key={m.id} className="break-words">
                <Link
                  href={workspaceHref(slug, `/customers/${m.id}`)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium underline underline-offset-2 hover:no-underline"
                >
                  <span className="font-mono">{m.customerCode}</span> {m.fullName}
                  <ExternalLink aria-hidden className="ml-1 inline size-3 align-[-1px]" />
                  <span className="sr-only"> (opens in a new tab)</span>
                </Link>{' '}
                <span>· same {matchedOnText(m.matchedOn)}</span>
              </li>
            ))}
          </ul>
          <p className="mt-1.5 pl-6 text-xs">
            Check before saving. You can still save if this is a different person.
          </p>
        </div>
      ) : null}
    </div>
  );
}
