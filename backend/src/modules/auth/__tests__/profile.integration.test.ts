import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MeDto } from '@buildora/shared';
import { uuidv7 } from '../../../shared/ids.js';
import { BrowserClient, buildAuthTestApp, tokenFromMail } from '../../../test/auth-client.js';
import { disconnectTestClients, ownerPrisma } from '../../../test/db.js';
import { hasTestDatabase } from '../../../test/helpers.js';

const PASSWORD = 'correct horse battery staple';

/** PATCH /me — users edit their own name and phone, nothing else. */
describe.skipIf(!hasTestDatabase)('my profile (API)', () => {
  let ctx: ReturnType<typeof buildAuthTestApp>;
  const freshEmail = () => `profile-${uuidv7().slice(-12)}@test.buildora.local`;

  /** Registers, verifies and signs in a new user; returns their browser client. */
  async function signedInUser(email = freshEmail()) {
    const client = await new BrowserClient(ctx.app).init();
    await client.post('/api/v1/auth/register', {
      fullName: 'Asha Mehta',
      email,
      password: PASSWORD,
    });
    await client.post('/api/v1/auth/email/verify', { token: tokenFromMail(ctx.mailbox, email) });
    const login = await client.post('/api/v1/auth/login', { email, password: PASSWORD });
    expect(login.status).toBe(200);
    return { client, email };
  }

  beforeAll(() => {
    ctx = buildAuthTestApp();
  });
  afterAll(async () => {
    await disconnectTestClients();
  });

  it('GET /me includes phone and member-since date', async () => {
    const { client, email } = await signedInUser();
    const res = await client.get('/api/v1/me');
    expect(res.status).toBe(200);
    const me = res.body.data as MeDto;
    expect(me.email).toBe(email);
    expect(me.phone).toBeNull();
    expect(Number.isNaN(Date.parse(me.createdAt))).toBe(false);
  });

  it('updates the signed-in user’s name and phone (trimmed) and returns the profile', async () => {
    const { client, email } = await signedInUser();
    const res = await client.patch('/api/v1/me', {
      fullName: '  Asha R. Mehta  ',
      phone: ' +91 98765-43210 ',
    });
    expect(res.status).toBe(200);
    const me = res.body.data as MeDto;
    expect(me).toMatchObject({ fullName: 'Asha R. Mehta', phone: '+91 98765-43210', email });

    const again = await client.get('/api/v1/me');
    expect(again.body.data).toMatchObject({ fullName: 'Asha R. Mehta', phone: '+91 98765-43210' });

    // An empty phone removes it; an omitted phone leaves it unchanged.
    const cleared = await client.patch('/api/v1/me', { fullName: 'Asha R. Mehta', phone: '' });
    expect((cleared.body.data as MeDto).phone).toBeNull();
    await client.patch('/api/v1/me', { fullName: 'Asha', phone: '022 2345 6789' });
    const kept = await client.patch('/api/v1/me', { fullName: 'Asha M' });
    expect(kept.body.data).toMatchObject({ fullName: 'Asha M', phone: '022 2345 6789' });
  });

  it('only changes the signed-in user, never another account', async () => {
    const alice = await signedInUser();
    const bob = await signedInUser();
    const bobBefore = (await bob.client.get('/api/v1/me')).body.data as MeDto;
    const res = await alice.client.patch('/api/v1/me', {
      fullName: 'Alice Changed',
      id: bobBefore.id,
      userId: bobBefore.id,
    });
    expect(res.status).toBe(200);
    expect((res.body.data as MeDto).id).not.toBe(bobBefore.id);
    const bobAfter = (await bob.client.get('/api/v1/me')).body.data as MeDto;
    expect(bobAfter.fullName).toBe(bobBefore.fullName);
  });

  it('ignores extra fields such as email or emailVerified (no mass assignment)', async () => {
    const { client, email } = await signedInUser();
    const res = await client.patch('/api/v1/me', {
      fullName: 'Asha Mehta',
      email: 'attacker@evil.example',
      emailVerified: false,
      mfaEnabled: true,
      passwordHash: 'x',
    });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ email, emailVerified: true, mfaEnabled: false });
    const row = await ownerPrisma().user.findUniqueOrThrow({
      where: { email },
      select: { email: true, emailVerifiedAt: true, mfaEnabled: true, passwordHash: true },
    });
    expect(row.email).toBe(email);
    expect(row.emailVerifiedAt).not.toBeNull();
    expect(row.mfaEnabled).toBe(false);
    expect(row.passwordHash).not.toBe('x');
  });

  it('rejects invalid input with 422 field errors', async () => {
    const { client } = await signedInUser();
    const short = await client.patch('/api/v1/me', { fullName: 'A' });
    expect(short.status).toBe(422);
    expect(short.body.error.details).toEqual(
      expect.arrayContaining([expect.objectContaining({ field: 'fullName' })]),
    );

    const missing = await client.patch('/api/v1/me', { phone: '9876543210' });
    expect(missing.status).toBe(422);

    for (const phone of ['abc1234567', '12345', '+91 98765 43210 1234567', '1--------1']) {
      const bad = await client.patch('/api/v1/me', { fullName: 'Asha', phone });
      expect(bad.status, phone).toBe(422);
      expect(bad.body.error.details).toEqual(
        expect.arrayContaining([expect.objectContaining({ field: 'phone' })]),
      );
    }

    const tooLong = await client.patch('/api/v1/me', { fullName: 'x'.repeat(151) });
    expect(tooLong.status).toBe(422);
  });

  it('requires the CSRF header', async () => {
    const { client } = await signedInUser();
    const res = await client.agent.patch('/api/v1/me').send({ fullName: 'No Csrf' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('CSRF_FAILED');
    const me = (await client.get('/api/v1/me')).body.data as MeDto;
    expect(me.fullName).toBe('Asha Mehta');
  });

  it('requires a signed-in user', async () => {
    const anonymous = await new BrowserClient(ctx.app).init();
    const res = await anonymous.patch('/api/v1/me', { fullName: 'Nobody' });
    expect(res.status).toBe(401);
    const bare = await request(ctx.app).get('/api/v1/me');
    expect(bare.status).toBe(401);
  });
});
