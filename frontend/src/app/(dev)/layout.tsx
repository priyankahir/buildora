import type { ReactNode } from 'react';
import { assertDevelopmentOnly } from './dev-only';

/**
 * Development-only routes (design system showcase, workspace preview with sample
 * data). Each page ALSO calls assertDevelopmentOnly() — see dev-only.ts for why.
 */
export default function DevLayout({ children }: { children: ReactNode }) {
  assertDevelopmentOnly();
  return children;
}
