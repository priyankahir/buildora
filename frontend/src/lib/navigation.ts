import type { Route } from 'next';

/**
 * Only same-site relative paths are allowed as a post-login destination.
 * Prevents open redirects such as ?next=https://evil.example or ?next=//evil.example.
 */
export function safeNextPath(value: string | string[] | undefined | null): Route | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw || raw.length > 500) return null;
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return null;
  if (/[\u0000-\u001f]/.test(raw)) return null;
  try {
    const url = new URL(raw, 'http://buildora.invalid');
    if (url.origin !== 'http://buildora.invalid') return null;
    return `${url.pathname}${url.search}` as Route;
  } catch {
    return null;
  }
}
