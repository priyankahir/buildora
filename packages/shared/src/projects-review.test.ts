import { describe, expect, it } from 'vitest';
import { isRealDate, projectInputSchema } from './projects.js';

const base = { name: 'Skyline Heights', code: 'SKY', projectType: 'RESIDENTIAL' };

describe('project dates', () => {
  it('accepts real calendar dates and empty values', async () => {
    const v = await projectInputSchema.validate({
      ...base,
      launchDate: '2024-02-29',
      expectedCompletionDate: '',
    });
    expect(v.launchDate).toBe('2024-02-29');
    expect(v.expectedCompletionDate).toBeNull();
  });

  it.each(['2026-02-31', '2026-13-45', '2025-02-29', '2026-00-10'])(
    'rejects the impossible date %s (it used to crash or shift when stored)',
    async (launchDate) => {
      await expect(projectInputSchema.validate({ ...base, launchDate })).rejects.toThrow(
        'Enter a real calendar date',
      );
    },
  );

  it('isRealDate', () => {
    expect(isRealDate('2026-12-25')).toBe(true);
    expect(isRealDate('2026-04-31')).toBe(false);
  });
});
