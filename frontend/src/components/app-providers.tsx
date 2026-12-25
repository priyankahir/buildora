'use client';

import { useEffect, type ReactNode } from 'react';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useUiPreferences } from '@/stores/ui-preferences';

/** App-wide client providers. TanStack Query joins here in Phase 4 (first API data). */
export function AppProviders({ children }: { children: ReactNode }) {
  useEffect(() => {
    // Load saved UI preferences after the first render (avoids hydration mismatch).
    void useUiPreferences.persist.rehydrate();
  }, []);
  return <TooltipProvider delayDuration={300}>{children}</TooltipProvider>;
}
