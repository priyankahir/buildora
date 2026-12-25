'use client';

import { Search, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

interface SearchInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  /** Debounce before onChange fires, so typing does not trigger a request per key. */
  debounceMs?: number;
  className?: string;
  'aria-label'?: string;
  /** Longest accepted query; match the API's limit for this search (default 100). */
  maxLength?: number;
}

export function SearchInput({
  value,
  onChange,
  placeholder = 'Search…',
  debounceMs = 300,
  className,
  'aria-label': ariaLabel = 'Search',
  maxLength = 100,
}: SearchInputProps) {
  const [draft, setDraft] = useState(value);
  const [syncedValue, setSyncedValue] = useState(value);
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  // Keep in sync when the parent resets the value (e.g. "Clear filters"):
  // adjust state during render instead of in an effect (React's recommended pattern).
  // What we report is the TRIMMED draft: when that comes back, keep the draft as typed,
  // or a pause after "Sky " would eat the space before the user types "Tower".
  if (value !== syncedValue) {
    setSyncedValue(value);
    if (value !== draft.trim()) setDraft(value);
  }

  useEffect(() => {
    if (draft.trim() === value) return;
    const timer = setTimeout(() => {
      onChangeRef.current(draft.trim());
    }, debounceMs);
    return () => {
      clearTimeout(timer);
    };
  }, [draft, value, debounceMs]);

  return (
    <div className={cn('relative w-full sm:w-64', className)}>
      <Search
        aria-hidden
        className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
      />
      <Input
        type="search"
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value);
        }}
        placeholder={placeholder}
        aria-label={ariaLabel}
        className="pr-8 pl-8 [&::-webkit-search-cancel-button]:appearance-none"
        maxLength={maxLength}
      />
      {draft ? (
        <button
          type="button"
          onClick={() => {
            setDraft('');
            onChangeRef.current('');
          }}
          className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
          aria-label="Clear search"
        >
          <X aria-hidden className="size-3.5" />
        </button>
      ) : null}
    </div>
  );
}
