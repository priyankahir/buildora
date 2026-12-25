import { notFound } from 'next/navigation';

/**
 * Call at the top of every development-only PAGE. A layout-level notFound() is not
 * enough: Next.js renders layouts and pages in parallel, so the page's content
 * would still be serialised into the 404 response.
 */
export function assertDevelopmentOnly(): void {
  if (process.env.NODE_ENV === 'production') notFound();
}
