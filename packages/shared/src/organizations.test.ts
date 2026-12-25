import { describe, expect, it } from 'vitest';
import { createOrganizationSchema, updateOrganizationSchema } from './organizations.js';

const valid = { name: 'Sunrise Builders', slug: 'sunrise-builders' };

describe('createOrganizationSchema', () => {
  it('applies India-first defaults', async () => {
    const out = await createOrganizationSchema.validate(valid);
    expect(out).toMatchObject({
      currency: 'INR',
      timeZone: 'Asia/Kolkata',
      fiscalYearStartMonth: 4,
    });
  });

  it('normalises slug, GSTIN and PAN', async () => {
    const out = await createOrganizationSchema.validate({
      ...valid,
      slug: '  Sunrise-Builders ',
      gstin: '24aaacs1234a1z5',
      pan: 'aaacs1234a',
    });
    expect(out.slug).toBe('sunrise-builders');
    expect(out.gstin).toBe('24AAACS1234A1Z5');
    expect(out.pan).toBe('AAACS1234A');
  });

  it.each(['ab', '-start', 'end-', 'double--hyphen', 'has space', 'UPPER_case', 'a'.repeat(51)])(
    'rejects slug %j',
    async (slug) => {
      await expect(createOrganizationSchema.validate({ ...valid, slug })).rejects.toThrow();
    },
  );

  it.each(['admin', 'api', 'buildora', 'select-organization'])(
    'rejects reserved slug %j',
    async (slug) => {
      await expect(createOrganizationSchema.validate({ ...valid, slug })).rejects.toThrow(
        /reserved/,
      );
    },
  );

  it('rejects malformed GSTIN, PAN and time zone', async () => {
    await expect(createOrganizationSchema.validate({ ...valid, gstin: '1234' })).rejects.toThrow(
      /GSTIN/,
    );
    await expect(createOrganizationSchema.validate({ ...valid, pan: 'ABC' })).rejects.toThrow(
      /PAN/,
    );
    await expect(
      createOrganizationSchema.validate({ ...valid, timeZone: 'Mars/Base' }),
    ).rejects.toThrow(/time zone/);
  });

  it('treats empty optional fields as absent', async () => {
    const out = await createOrganizationSchema.validate({ ...valid, gstin: '', pan: '   ' });
    expect(out.gstin).toBeUndefined();
    expect(out.pan).toBeUndefined();
  });
});

describe('updateOrganizationSchema', () => {
  it('does not accept a slug change (unknown fields are stripped)', async () => {
    const out = await updateOrganizationSchema.validate(
      { name: 'New Name', slug: 'hijack' },
      { stripUnknown: true },
    );
    expect(out).toEqual({ name: 'New Name' });
  });
});
