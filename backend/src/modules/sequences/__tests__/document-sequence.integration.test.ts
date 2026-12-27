import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '../../../database/tenant.js';
import {
  createOrganization,
  createUser,
  disconnectTestClients,
  testPrisma,
} from '../../../test/db.js';
import { hasTestDatabase } from '../../../test/helpers.js';
import { nextSequenceValue } from '../document-sequence.js';

/** Gapless numbering: unique under concurrency, no holes after rollbacks, per organization. */
describe.skipIf(!hasTestDatabase)('document sequences (database)', () => {
  const orgs = { a: { id: '', userId: '' }, b: { id: '', userId: '' } };

  const next = (org: { id: string; userId: string }, key: string) =>
    withTenant(testPrisma(), { organizationId: org.id, userId: org.userId }, (tx) =>
      nextSequenceValue(tx, org.id, key),
    );

  beforeAll(async () => {
    const ownerA = await createUser('Sequence Owner A');
    const ownerB = await createUser('Sequence Owner B');
    orgs.a = { id: (await createOrganization(ownerA.id, 'Sequence A')).id, userId: ownerA.id };
    orgs.b = { id: (await createOrganization(ownerB.id, 'Sequence B')).id, userId: ownerB.id };
  }, 60_000);

  afterAll(async () => {
    await disconnectTestClients();
  });

  it('starts at 1 and counts up', async () => {
    expect(await next(orgs.a, 'test.basic')).toBe(1);
    expect(await next(orgs.a, 'test.basic')).toBe(2);
    expect(await next(orgs.a, 'test.basic')).toBe(3);
  });

  it('a rolled-back transaction gives its number back (no gaps)', async () => {
    expect(await next(orgs.a, 'test.rollback')).toBe(1);
    await expect(
      withTenant(testPrisma(), { organizationId: orgs.a.id, userId: orgs.a.userId }, async (tx) => {
        expect(await nextSequenceValue(tx, orgs.a.id, 'test.rollback')).toBe(2);
        throw new Error('business rule failed after allocation');
      }),
    ).rejects.toThrow('business rule failed after allocation');
    expect(await next(orgs.a, 'test.rollback')).toBe(2);
  });

  it('concurrent transactions get distinct, consecutive numbers (also on first use)', async () => {
    const values = await Promise.all(Array.from({ length: 10 }, () => next(orgs.a, 'test.race')));
    expect([...values].sort((x, y) => x - y)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it('each organization has its own counter', async () => {
    await next(orgs.a, 'test.per-org');
    await next(orgs.a, 'test.per-org');
    expect(await next(orgs.b, 'test.per-org')).toBe(1);
    expect(await next(orgs.a, 'test.per-org')).toBe(3);
  });

  it("cannot allocate from another organization's counter (RLS)", async () => {
    await expect(
      withTenant(testPrisma(), { organizationId: orgs.a.id, userId: orgs.a.userId }, (tx) =>
        nextSequenceValue(tx, orgs.b.id, 'test.per-org'),
      ),
    ).rejects.toThrow();
    expect(await next(orgs.b, 'test.per-org')).toBe(2);
  });
});
