import { SignJWT } from 'jose';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { uuidv7 } from '../../../shared/ids.js';
import { BrowserClient, buildAuthTestApp, tokenFromMail } from '../../../test/auth-client.js';
import { disconnectTestClients, ownerPrisma, testPrisma } from '../../../test/db.js';
import { hasTestDatabase } from '../../../test/helpers.js';
import { LOCKOUT_THRESHOLD } from '../auth.service.js';

const PASSWORD = 'correct horse battery staple';

/** SEC-AUTH / SEC-SES (docs/SECURITY_TEST_PLAN.md) against the real database. */
describe.skipIf(!hasTestDatabase)('authentication (API)', () => {
  let ctx: ReturnType<typeof buildAuthTestApp>;
  const freshEmail = () => `auth-${uuidv7().slice(-12)}@test.buildora.local`;

  async function registeredVerifiedUser(email = freshEmail()) {
    const client = await new BrowserClient(ctx.app).init();
    await client.post('/api/v1/auth/register', {
      fullName: 'Asha Mehta',
      email,
      password: PASSWORD,
    });
    await client.post('/api/v1/auth/email/verify', { token: tokenFromMail(ctx.mailbox, email) });
    return email;
  }

  async function signedIn(email: string) {
    return (await signedInWithCookies(email)).client;
  }

  /** Signs in and also returns the cookie values (as an attacker who stole them would have). */
  async function signedInWithCookies(email: string) {
    const client = await new BrowserClient(ctx.app).init();
    const res = await client.post('/api/v1/auth/login', { email, password: PASSWORD });
    expect(res.status).toBe(200);
    const cookies = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
    const value = (name: string) =>
      cookies
        .find((c) => c.startsWith(`${name}=`))
        ?.split(';')[0]
        ?.slice(name.length + 1) ?? '';
    return { client, access: value('bld_at'), refresh: value('bld_rt') };
  }

  beforeAll(() => {
    ctx = buildAuthTestApp();
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  afterAll(async () => {
    await disconnectTestClients();
  });

  describe('registration and email verification', () => {
    it('AUTH-02: answers identically for new and existing emails (no enumeration)', async () => {
      const email = freshEmail();
      const client = await new BrowserClient(ctx.app).init();
      const first = await client.post('/api/v1/auth/register', {
        fullName: 'Asha',
        email,
        password: PASSWORD,
      });
      const second = await client.post('/api/v1/auth/register', {
        fullName: 'Asha',
        email,
        password: PASSWORD,
      });
      expect(first.status).toBe(202);
      expect(second.status).toBe(202);
      expect(second.body).toEqual(first.body);
      const mails = ctx.mailbox.sent.filter((m) => m.to === email).map((m) => m.subject);
      expect(mails).toEqual([
        'Verify your email for Buildora',
        'You already have a Buildora account',
      ]);
    });

    it('AUTH-01: stores an Argon2id hash, never the password', async () => {
      const email = await registeredVerifiedUser();
      const user = await testPrisma().user.findUniqueOrThrow({ where: { email } });
      expect(user.passwordHash).toMatch(/^\$argon2id\$/);
      expect(user.passwordHash).not.toContain(PASSWORD);
    });

    it('rejects weak passwords and passwords equal to the email', async () => {
      const client = await new BrowserClient(ctx.app).init();
      const email = freshEmail();
      const weak = await client.post('/api/v1/auth/register', {
        fullName: 'A B',
        email,
        password: 'short',
      });
      expect(weak.status).toBe(422);
      const same = await client.post('/api/v1/auth/register', {
        fullName: 'A B',
        email,
        password: email,
      });
      expect(same.status).toBe(422);
    });

    it('verification links work once', async () => {
      const email = freshEmail();
      const client = await new BrowserClient(ctx.app).init();
      await client.post('/api/v1/auth/register', { fullName: 'Asha', email, password: PASSWORD });
      const token = tokenFromMail(ctx.mailbox, email);
      expect((await client.post('/api/v1/auth/email/verify', { token })).status).toBe(200);
      const again = await client.post('/api/v1/auth/email/verify', { token });
      expect(again.status).toBe(400);
      expect(again.body.error.code).toBe('INVALID_OR_EXPIRED_LINK');
    });

    it('AUTH-05: an unverified user can sign in but cannot create an organization', async () => {
      const email = freshEmail();
      const client = await new BrowserClient(ctx.app).init();
      await client.post('/api/v1/auth/register', { fullName: 'Asha', email, password: PASSWORD });
      await client.post('/api/v1/auth/login', { email, password: PASSWORD });
      const me = await client.get('/api/v1/me');
      expect(me.body.data.emailVerified).toBe(false);
      const org = await client.post('/api/v1/organizations', {
        name: 'Too Early',
        slug: `early-${uuidv7().slice(-8)}`,
      });
      expect(org.status).toBe(403);
      expect(org.body.error.code).toBe('EMAIL_NOT_VERIFIED');
    });
  });

  describe('login', () => {
    it('SES-06: sets HttpOnly, SameSite=Lax cookies and never returns tokens in the body', async () => {
      const email = await registeredVerifiedUser();
      const client = await new BrowserClient(ctx.app).init();
      const res = await client.post('/api/v1/auth/login', { email, password: PASSWORD });
      expect(res.status).toBe(200);
      const cookies = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
      const access = cookies.find((c) => c.startsWith('bld_at='));
      const refresh = cookies.find((c) => c.startsWith('bld_rt='));
      for (const cookie of [access, refresh]) {
        expect(cookie).toBeDefined();
        expect(cookie).toMatch(/HttpOnly/i);
        expect(cookie).toMatch(/SameSite=Lax/i);
        expect(cookie).toMatch(/Path=\//);
      }
      expect(JSON.stringify(res.body)).not.toMatch(/eyJ|bld_rt/);
      expect(res.body.data).toMatchObject({ email, emailVerified: true });
    });

    it('AUTH-02: wrong password and unknown email look identical', async () => {
      const email = await registeredVerifiedUser();
      const client = await new BrowserClient(ctx.app).init();
      const wrong = await client.post('/api/v1/auth/login', {
        email,
        password: 'not the password!',
      });
      const unknown = await client.post('/api/v1/auth/login', {
        email: freshEmail(),
        password: 'whatever!!',
      });
      expect(wrong.status).toBe(401);
      expect(unknown.status).toBe(401);
      expect(wrong.body.error.code).toBe('INVALID_CREDENTIALS');
      expect({ ...wrong.body.error, requestId: 0 }).toEqual({
        ...unknown.body.error,
        requestId: 0,
      });
    });

    it('AUTH-03: locks the account after repeated failures, then even the right password fails', async () => {
      const email = await registeredVerifiedUser();
      const client = await new BrowserClient(ctx.app).init();
      for (let i = 0; i < LOCKOUT_THRESHOLD; i++) {
        await client.post('/api/v1/auth/login', { email, password: `wrong-password-${i}` });
      }
      const locked = await client.post('/api/v1/auth/login', { email, password: PASSWORD });
      expect(locked.status).toBe(401);
      const user = await testPrisma().user.findUniqueOrThrow({ where: { email } });
      expect(user.lockedUntil?.getTime()).toBeGreaterThan(Date.now());
      const events = await ownerPrisma().securityEvent.count({
        where: { userId: user.id, type: 'LOGIN_LOCKED_OUT' },
      });
      expect(events).toBeGreaterThanOrEqual(1);
    });
  });

  describe('sessions and tokens', () => {
    it('requires a session for /me', async () => {
      expect((await request(ctx.app).get('/api/v1/me')).status).toBe(401);
      const client = await signedIn(await registeredVerifiedUser());
      expect((await client.get('/api/v1/me')).status).toBe(200);
    });

    it('SES-07: rejects tampered and unsigned tokens', async () => {
      const forged = await new SignJWT({ sid: uuidv7() })
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject(uuidv7())
        .setIssuer('buildora-api')
        .setAudience('buildora-web')
        .setExpirationTime('5m')
        .sign(new TextEncoder().encode('a-different-secret-that-is-long-enough-12345'));
      const unsigned = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(`{"sub":"${uuidv7()}"}`).toString('base64url')}.`;
      for (const token of [forged, unsigned, 'garbage']) {
        const res = await request(ctx.app).get('/api/v1/me').set('Cookie', `bld_at=${token}`);
        expect(res.status).toBe(401);
      }
    });

    it('SES-01: an expired access token asks the client to refresh', async () => {
      const expired = await new SignJWT({ sid: uuidv7() })
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject(uuidv7())
        .setIssuer('buildora-api')
        .setAudience('buildora-web')
        .setIssuedAt(Math.floor(Date.now() / 1000) - 3600)
        .setExpirationTime(Math.floor(Date.now() / 1000) - 60)
        .sign(new TextEncoder().encode(ctx.config.auth.jwtAccessSecret));
      const res = await request(ctx.app).get('/api/v1/me').set('Cookie', `bld_at=${expired}`);
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('TOKEN_EXPIRED');
    });

    it('SES-02/03: rotates refresh tokens and revokes the session when an old one is replayed', async () => {
      // Capture the current refresh token as an attacker would.
      const { client, refresh: stolen } = await signedInWithCookies(await registeredVerifiedUser());
      expect(stolen).not.toBe('');

      expect((await client.post('/api/v1/auth/refresh')).status).toBe(204); // legit rotation

      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(Date.now() + 60_000); // well past the concurrent-refresh grace window
      const replay = await request(ctx.app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', [`bld_rt=${stolen}`, 'bld_csrf=x'])
        .set('X-CSRF-Token', 'x');
      expect(replay.status).toBe(401);
      vi.useRealTimers();

      // The legitimate user's session is gone too: the whole family is revoked.
      expect((await client.get('/api/v1/me')).status).toBe(401);
    });

    it('tolerates two tabs refreshing at the same moment', async () => {
      const client = await signedIn(await registeredVerifiedUser());
      const [a, b] = await Promise.all([
        client.post('/api/v1/auth/refresh'),
        client.post('/api/v1/auth/refresh'),
      ]);
      expect([a.status, b.status]).toEqual([204, 204]);
      expect((await client.get('/api/v1/me')).status).toBe(200);
    });

    it('SES-04: logout revokes the session immediately', async () => {
      const { client, access } = await signedInWithCookies(await registeredVerifiedUser());
      expect((await client.post('/api/v1/auth/logout')).status).toBe(204);
      // Even a copied access token (still unexpired) no longer works.
      const reuse = await request(ctx.app).get('/api/v1/me').set('Cookie', `bld_at=${access}`);
      expect(reuse.status).toBe(401);
    });

    it('SES-05: lists sessions and signs out other devices', async () => {
      const email = await registeredVerifiedUser();
      const laptop = await signedIn(email);
      const phone = await signedIn(email);
      const list = await laptop.get('/api/v1/me/sessions');
      expect(list.body.data.length).toBeGreaterThanOrEqual(2);
      expect(list.body.data.filter((s: { current: boolean }) => s.current)).toHaveLength(1);

      const res = await laptop.post('/api/v1/me/sessions/revoke-others');
      expect(res.body.data.revoked).toBeGreaterThanOrEqual(1);
      expect((await phone.get('/api/v1/me')).status).toBe(401);
      expect((await laptop.get('/api/v1/me')).status).toBe(200);
    });
  });

  describe('passwords', () => {
    it('AUTH-06: reset works once and signs out every device', async () => {
      const email = await registeredVerifiedUser();
      const device = await signedIn(email);
      const anon = await new BrowserClient(ctx.app).init();

      expect((await anon.post('/api/v1/auth/password/forgot', { email })).status).toBe(202);
      const unknown = await anon.post('/api/v1/auth/password/forgot', { email: freshEmail() });
      expect(unknown.status).toBe(202); // no enumeration

      const token = tokenFromMail(ctx.mailbox, email);
      const newPassword = 'a brand new passphrase 2026';
      expect(
        (await anon.post('/api/v1/auth/password/reset', { token, password: newPassword })).status,
      ).toBe(204);
      expect(
        (await anon.post('/api/v1/auth/password/reset', { token, password: newPassword })).status,
      ).toBe(400);

      expect((await device.get('/api/v1/me')).status).toBe(401);
      const oldLogin = await anon.post('/api/v1/auth/login', { email, password: PASSWORD });
      expect(oldLogin.status).toBe(401);
      expect((await anon.post('/api/v1/auth/login', { email, password: newPassword })).status).toBe(
        200,
      );
    });

    it('change password needs the current one and signs out other devices only', async () => {
      const email = await registeredVerifiedUser();
      const laptop = await signedIn(email);
      const phone = await signedIn(email);
      const wrong = await laptop.post('/api/v1/me/password', {
        currentPassword: 'nope nope nope',
        newPassword: 'another good passphrase',
      });
      expect(wrong.status).toBe(422);
      const ok = await laptop.post('/api/v1/me/password', {
        currentPassword: PASSWORD,
        newPassword: 'another good passphrase',
      });
      expect(ok.status).toBe(204);
      expect((await laptop.get('/api/v1/me')).status).toBe(200);
      expect((await phone.get('/api/v1/me')).status).toBe(401);
    });
  });

  describe('CSRF and rate limiting', () => {
    it('CSRF-01/02: refuses state changes without the token or from another origin', async () => {
      const client = await new BrowserClient(ctx.app).init();
      const noHeader = await client.agent
        .post('/api/v1/auth/login')
        .send({ email: 'a@b.co', password: 'x' });
      expect(noHeader.status).toBe(403);
      expect(noHeader.body.error.code).toBe('CSRF_FAILED');
      const foreign = await client
        .post('/api/v1/auth/login', { email: 'a@b.co', password: 'x' })
        .set('Origin', 'https://evil.example');
      expect(foreign.status).toBe(403);
    });

    it('AUTH-04: throttles sign-in attempts per IP', async () => {
      const limited = buildAuthTestApp({ rateLimits: { auth: { windowMs: 60_000, limit: 3 } } });
      const client = await new BrowserClient(limited.app).init();
      const statuses: number[] = [];
      for (let i = 0; i < 4; i++) {
        statuses.push(
          (await client.post('/api/v1/auth/login', { email: 'x@y.co', password: 'whatever!' }))
            .status,
        );
      }
      expect(statuses.slice(0, 2)).toEqual([401, 401]);
      expect(statuses.at(-1)).toBe(429);
    });
  });
});
