'use client';

import { Rows3, Rows4 } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useUiPreferences } from '@/stores/ui-preferences';

interface DataTableToolbarProps {
  /** Search input and filter dropdowns. */
  children?: ReactNode;
  /** Shown when any filter is active. */
  onReset?: (() => void) | undefined;
  /** Right-aligned actions (export, column options). */
  actions?: ReactNode;
}

export function DataTableToolbar({ children, onReset, actions }: DataTableToolbarProps) {
  const density = useUiPreferences((s) => s.tableDensity);
  const setDensity = useUiPreferences((s) => s.setTableDensity);
  const compact = density === 'compact';

  return (
    <div className="flex items-start justify-between gap-2 sm:items-center">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
        {children}
        {onReset ? (
          <Button variant="ghost" onClick={onReset}>
            Reset
          </Button>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {actions}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="outline"
              size="icon"
              aria-pressed={compact}
              aria-label="Compact rows"
              onClick={() => {
                setDensity(compact ? 'comfortable' : 'compact');
              }}
            >
              {compact ? <Rows3 /> : <Rows4 />}
            </Button>
          </TooltipTrigger>
          <TooltipContent>{compact ? 'Comfortable rows' : 'Compact rows'}</TooltipContent>
        </Tooltip>
      </div>
    </div>
  );
}
