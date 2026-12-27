'use client';

import { useId, useState } from 'react';
import { SearchInput } from '@/components/shared/search-input';
import { Skeleton } from '@/components/ui/skeleton';
import { useCustomerSearch } from '@/features/crm/api';
import { useWorkspace } from '@/features/workspace/workspace-context';
import { cn } from '@/lib/utils';
import { errorText } from './errors';

export interface PickedCustomer {
  id: string;
  customerCode: string;
  fullName: string;
}

/**
 * Choose one customer: search by name, code, phone or email. Archived customers are
 * never listed (the customers API hides them by default). `exclude` hides customers
 * already used elsewhere in the form (e.g. the primary applicant).
 */
export function CustomerPicker({
  open,
  label,
  chosen,
  exclude = [],
  onChoose,
}: {
  open: boolean;
  label: string;
  chosen: PickedCustomer | null;
  exclude?: string[];
  onChoose: (customer: PickedCustomer) => void;
}) {
  const { context } = useWorkspace();
  const [q, setQ] = useState('');
  const name = useId();
  const results = useCustomerSearch(context.organization.id, q, open);
  const rows = (results.data?.data ?? []).filter((c) => !exclude.includes(c.id));
  const list = chosen && !rows.some((c) => c.id === chosen.id) ? [chosen, ...rows] : rows;

  return (
    <div className="grid gap-3">
      <SearchInput
        value={q}
        onChange={setQ}
        placeholder="Search name, customer code, phone or email"
        aria-label={`Search customers for ${label.toLowerCase()}`}
        className="sm:w-full"
      />
      {results.isPending ? (
        <div className="space-y-2">
          <Skeleton className="h-12" />
          <Skeleton className="h-12" />
        </div>
      ) : results.isError ? (
        <p role="alert" className="text-[13px] text-danger-text">
          {errorText(results.error, 'Could not search customers.')}
        </p>
      ) : list.length === 0 ? (
        <p className="rounded-md bg-muted/50 px-3 py-4 text-center text-[13px] text-muted-foreground">
          {q ? 'No customer matches this search.' : 'No customers yet. Add one under Customers.'}
        </p>
      ) : (
        <fieldset className="grid max-h-60 gap-1.5 overflow-y-auto">
          <legend className="sr-only">{label}</legend>
          {list.map((c) => (
            <label
              key={c.id}
              className={cn(
                'flex cursor-pointer items-center gap-3 rounded-md border px-3 py-2 text-[13px] transition-colors hover:bg-muted/50',
                'has-checked:border-primary has-checked:bg-secondary has-focus-visible:ring-2 has-focus-visible:ring-ring',
              )}
            >
              <input
                type="radio"
                name={name}
                value={c.id}
                checked={chosen?.id === c.id}
                onChange={() => {
                  onChoose({ id: c.id, customerCode: c.customerCode, fullName: c.fullName });
                }}
                className="size-4 accent-primary"
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{c.fullName}</span>
                <span className="block text-xs text-muted-foreground">
                  <span className="font-mono">{c.customerCode}</span>
                  {'phone' in c ? ` · ${c.phone}` : ''}
                </span>
              </span>
            </label>
          ))}
        </fieldset>
      )}
    </div>
  );
}
