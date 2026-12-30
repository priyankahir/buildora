'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from 'next-themes';
import { useEffect, useState, type ReactNode } from 'react';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ApiError } from '@/lib/api-client';
import { useUiPreferences } from '@/stores/ui-preferences';

function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        refetchOnWindowFocus: false,
        // Retry network blips, never client errors (403/404/422 will not fix themselves).
        retry: (failureCount, error) =>
          failureCount < 2 &&
          !(error instanceof ApiError && error.status >= 400 && error.status < 500),
      },
      mutations: { retry: false },
    },
  });
}

/**
 * App-wide client providers: theme, server state (TanStack Query), tooltips, UI
 * preferences. The theme (light, dark or the device setting) is stored in the browser by
 * next-themes; its small inline script runs before the page paints (no white flash) and
 * carries this request's CSP nonce.
 */
export function AppProviders({ nonce, children }: { nonce?: string; children: ReactNode }) {
  const [queryClient] = useState(createQueryClient);
  useEffect(() => {
    // Load saved UI preferences after the first render (avoids hydration mismatch).
    void useUiPreferences.persist.rehydrate();
  }, []);
  return (
    <ThemeProvider
      attribute="class"
      storageKey="buildora-theme"
      defaultTheme="system"
      enableSystem
      disableTransitionOnChange
      {...(nonce ? { nonce } : {})}
    >
      <QueryClientProvider client={queryClient}>
        <TooltipProvider delayDuration={300}>{children}</TooltipProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}
