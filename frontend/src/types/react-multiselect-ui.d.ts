/**
 * Types for react-multiselect-ui 2.1.0 (npm publisher parag.vora). The package ships an empty
 * `index.d.ts`, so its props are declared here from its README and its published code.
 * Use it only through `components/shared/multi-select.tsx` (brand colours, search by label).
 */
declare module 'react-multiselect-ui' {
  import type { ForwardRefExoticComponent, RefAttributes } from 'react';

  export interface MultiSelectOption {
    value: string;
    label: string;
    disabled?: boolean;
  }

  export interface MultiSelectProps {
    options: MultiSelectOption[];
    value?: string[];
    onValueChange?: (value: string[]) => void;
    placeholder?: string;
    searchPlaceholder?: string;
    emptyText?: string;
    disabled?: boolean;
    maxCount?: number;
    clearable?: boolean;
    /** Extra classes for the trigger button. */
    className?: string;
    /** Extra classes for the dropdown panel. */
    contentClassName?: string;
    'aria-label'?: string;
    mode?: 'multi' | 'single';
    showSelectAll?: boolean;
    loading?: boolean;
  }

  export const MultiSelect: ForwardRefExoticComponent<
    MultiSelectProps & RefAttributes<HTMLButtonElement>
  >;
}
