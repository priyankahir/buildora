import { describe, expect, it } from 'vitest';
import { safeNextPath } from './navigation';

describe('safeNextPath (open-redirect protection)', () => {
  it('allows in-app paths', () => {
    expect(safeNextPath('/o/sunrise/dashboard')).toBe('/o/sunrise/dashboard');
    expect(safeNextPath('/invite/abc?x=1')).toBe('/invite/abc?x=1');
  });

  it.each([
    'https://evil.example',
    '//evil.example',
    '/\\evil.example',
    'javascript:alert(1)',
    'evil.example',
    '',
    undefined,
  ])('rejects %j', (value) => {
    expect(safeNextPath(value)).toBeNull();
  });

  it('keeps encoded characters harmless inside the path', () => {
    // Stays a same-site relative path; the browser cannot be sent elsewhere.
    expect(safeNextPath('/%0d%0aLocation:evil')).toMatch(/^\/[^/]/);
  });
});
