'use client';

import { useCallback, useMemo } from 'react';
import { MultiSelect as PackageMultiSelect } from 'react-multiselect-ui';

export interface MultiSelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

interface MultiSelectProps {
  /** Id of the trigger, for the field label (`FieldShell` htmlFor). */
  id: string;
  options: MultiSelectOption[];
  value: string[];
  onChange: (value: string[]) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  disabled?: boolean;
  invalid?: boolean;
  /** Id of the hint or error text. */
  describedBy?: string | undefined;
  'aria-label': string;
}

/**
 * Multi-select field: react-multiselect-ui (npm publisher parag.vora) in Buildora colours.
 *
 * - The package searches option values, so it gets each option's label as its value (made
 *   unique) and the ids are mapped back here; searching "Sales" finds the Sales role.
 * - Its grey palette is remapped to the brand tokens by `.multi-select-theme` (globals.css).
 * - It has no `id` prop: id and ARIA state are set on the trigger through the ref.
 * - Patched (.yarn/patches): the panel renders inside an open dialog (focus and clicks work
 *   there) and the chip/clear shortcuts are no longer buttons nested in the trigger button.
 */
export function MultiSelect({
  id,
  options,
  value,
  onChange,
  placeholder = 'Select…',
  searchPlaceholder = 'Search…',
  emptyText = 'No matches.',
  disabled,
  invalid,
  describedBy,
  'aria-label': ariaLabel,
}: MultiSelectProps) {
  const { packageOptions, toKey, toValue } = useMemo(() => {
    const seen = new Map<string, number>();
    const keyByValue = new Map<string, string>();
    const valueByKey = new Map<string, string>();
    const mapped = options.map((option) => {
      const count = (seen.get(option.label) ?? 0) + 1;
      seen.set(option.label, count);
      const key = count === 1 ? option.label : `${option.label} (${count})`;
      keyByValue.set(option.value, key);
      valueByKey.set(key, option.value);
      return { value: key, label: option.label, disabled: option.disabled ?? false };
    });
    return {
      packageOptions: mapped,
      toKey: (v: string) => keyByValue.get(v),
      toValue: (k: string) => valueByKey.get(k),
    };
  }, [options]);

  const selectedKeys = value.map(toKey).filter((k): k is string => k !== undefined);
  const selectedLabels = options.filter((o) => value.includes(o.value)).map((o) => o.label);

  const triggerRef = useCallback(
    (element: HTMLButtonElement | null) => {
      if (!element) return;
      element.id = id;
      if (invalid) element.setAttribute('aria-invalid', 'true');
      else element.removeAttribute('aria-invalid');
      if (describedBy) element.setAttribute('aria-describedby', describedBy);
      else element.removeAttribute('aria-describedby');
    },
    [id, invalid, describedBy],
  );

  return (
    <PackageMultiSelect
      ref={triggerRef}
      options={packageOptions}
      value={selectedKeys}
      onValueChange={(keys) => {
        onChange(keys.map(toValue).filter((v): v is string => v !== undefined));
      }}
      placeholder={placeholder}
      searchPlaceholder={searchPlaceholder}
      emptyText={emptyText}
      disabled={disabled ?? false}
      // The chips are hidden from assistive tech (patched package), so the name carries them.
      aria-label={
        selectedLabels.length > 0 ? `${ariaLabel}: ${selectedLabels.join(', ')}` : ariaLabel
      }
      className="multi-select-theme border-input bg-transparent shadow-xs hover:border-ring focus-visible:ring-ring/50 aria-invalid:border-destructive dark:border-input dark:bg-input/30 dark:hover:border-ring dark:focus-visible:ring-ring/50"
      contentClassName="multi-select-theme multi-select-panel pointer-events-auto border-border bg-popover text-popover-foreground dark:border-border dark:bg-popover"
    />
  );
}
