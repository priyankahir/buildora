import { describe, expect, it } from 'vitest';
import { redactUrl } from '../request-logger.js';

describe('redactUrl (access log)', () => {
  it('removes the invitation token from the path', () => {
    const token = 'Zx9_aB-12cdEFgh34ijKLmn56opQRst78uv';
    expect(redactUrl(`/api/v1/invitations/${token}`)).toBe('/api/v1/invitations/[REDACTED]');
    expect(redactUrl(`/api/v1/invitations/${token}/accept`)).toBe(
      '/api/v1/invitations/[REDACTED]/accept',
    );
  });

  it('masks token-like query values and leaves other URLs alone', () => {
    expect(redactUrl('/x?token=abc&page=2')).toBe('/x?token=[REDACTED]&page=2');
    expect(redactUrl('/api/v1/organization/invitations/0193f5a8-3c1e-7a9b-8c2d-1234567890ab')).toBe(
      '/api/v1/organization/invitations/0193f5a8-3c1e-7a9b-8c2d-1234567890ab',
    );
    expect(redactUrl('/api/v1/organization/units?projectId=1')).toBe(
      '/api/v1/organization/units?projectId=1',
    );
    expect(redactUrl(undefined)).toBeUndefined();
  });
});
