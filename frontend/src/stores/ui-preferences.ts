import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

export type TableDensity = 'comfortable' | 'compact';

interface UiPreferences {
  tableDensity: TableDensity;
  setTableDensity: (density: TableDensity) => void;
}

/**
 * Per-browser UI preferences (never auth data, never business data).
 * Storage access is wrapped so private browsing or blocked storage cannot crash the app.
 */
const safeStorage = createJSONStorage(() => {
  try {
    // UI preferences only, by design (never auth or business data).
    return window.localStorage;
  } catch {
    return {
      getItem: () => null,
      setItem: () => undefined,
      removeItem: () => undefined,
    };
  }
});

export const useUiPreferences = create<UiPreferences>()(
  persist(
    (set) => ({
      tableDensity: 'comfortable',
      setTableDensity: (tableDensity) => {
        set({ tableDensity });
      },
    }),
    {
      name: 'buildora-ui-preferences',
      storage: safeStorage,
      version: 1,
      // Rehydrated after mount (see <AppProviders>) so server and first client
      // render match — no hydration mismatch.
      skipHydration: true,
    },
  ),
);
