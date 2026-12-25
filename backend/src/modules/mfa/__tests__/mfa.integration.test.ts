import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MfaSetupDto, RecoveryCodesDto } from '@buildora/shared';
import { uuidv7 } from '../../../shared/ids.js';
import { BrowserClient, buildAuthTestApp, tokenFromMail } from '../../../test/auth-client.js';
import { disconnectTestClients, ownerPrisma, testPrisma } from '../../../test/db.js';
import { hasTestDatabase } from '../../../test/helpers.js';
import { MFA_CHALLENGE_MAX_ATTEMPTS } from '../mfa.service.js';
import { base32Decode, hotp, timeStep } from '../totp.js';

const PASSWORD = 'correct horse battery staple';

/** Authenticator code for a step offset (codes are single-use, so tests use fresh steps). */
const codeAt = (secret: string, offset = 0) =>
  hotp(base32Decode(secret), timeStep(Date.now()) + offset);

/** Two-factor sign-in end to end, with real cookies (SEC-AUTH MFA tests). */
describe.skipIf(!hasTestDatabase)('two-factor authentication (API)', () => {
  let ctx: ReturnType<typeof buildAuthTestApp>;

  beforeAll(() => {
    ctx = buildAuthTestApp();
  });
  afterAll(async () => {
    await disconnectTestClients();
  });

  async function signedInUser() {
    const email = `mfa-${uuidv7().slice(-12)}@test.buildora.local`;
    const client = await new BrowserClient(ctx.app).init();
    await client.post('/api/v1/auth/register', {
      fullName: 'Mira Factor',
      email,
      password: PASSWORD,
    });
    await client.post('/api/v1/auth/email/verify', { token: tokenFromMail(ctx.mailbox, email) });
    const login = await client.post('/api/v1/auth/login', { email, password: PASSWORD });
    expect(login.status).toBe(200);
    return { client, email };
  }

  /** Enrol: setup → confirm. Returns the secret and recovery codes. */
  async function enrol(client: BrowserClient) {
    const setup = await client.post('/api/v1/me/mfa/setup');
    expect(setup.status).toBe(200);
    const { secret, otpauthUri } = setup.body.data as MfaSetupDto;
    expect(otpauthUri).toContain(`secret=${secret}`);
    const confirm = await client.post('/api/v1/me/mfa/confirm', { code: codeAt(secret, -1) });
    expect(confirm.status).toBe(200);
    return { secret, codes: (confirm.body.data as RecoveryCodesDto).codes };
  }

  async function passwordStep(email: string) {
    const client = await new BrowserClient(ctx.app).init();
    const res = await client.post('/api/v1/auth/login', { email, password: PASSWORD });
    return { client, res };
  }

  it('enrolment stores the secret encrypted and issues 10 recovery codes', async () => {
    const { client, email } = await signedInUser();
    expect((await client.get('/api/v1/me/mfa')).body.data.enabled).toBe(false);
    const { secret, codes } = await enrol(client);
    expect(codes).toHaveLength(10);
    expect(codes[0]).toMatch(/^[a-z0-9]{5}-[a-z0-9]{5}$/);

    const status = (await client.get('/api/v1/me/mfa')).body.data;
    expect(status).toMatchObject({ enabled: true, recoveryCodesRemaining: 10 });
    expect((await client.get('/api/v1/me')).body.data.mfaEnabled).toBe(true);

    const row = await testPrisma().userMfaFactor.findFirstOrThrow({
      where: { user: { email } },
      select: { secretEncrypted: true },
    });
    expect(row.secretEncrypted).not.toContain(secret);
    const stored = await testPrisma().userRecoveryCode.findMany({
      where: { user: { email } },
      select: { codeHash: true },
    });
    expect(stored.some((c) => codes.includes(c.codeHash))).toBe(false);
    expect(ctx.mailbox.sent.at(-1)?.subject).toBe('Two-factor authentication turned on');
  });

  it('a wrong code does not turn it on; setup twice is refused once enabled', async () => {
    const { client } = await signedInUser();
    await client.post('/api/v1/me/mfa/setup');
    const wrong = await client.post('/api/v1/me/mfa/confirm', { code: '000000' });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.code).toBe('INVALID_MFA_CODE');
    expect((await client.get('/api/v1/me/mfa')).body.data.enabled).toBe(false);
    await enrol(client);
    expect((await client.post('/api/v1/me/mfa/setup')).status).toBe(409);
  });

  it('sign-in asks for the code; the challenge lives only in an HttpOnly cookie', async () => {
    const { client, email } = await signedInUser();
    const { secret } = await enrol(client);

    const { client: device, res } = await passwordStep(email);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ mfaRequired: true });
    const cookies = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
    expect(cookies.some((c) => /^bld_mfa=.+HttpOnly/i.test(c))).toBe(true);
    expect(cookies.some((c) => c.startsWith('bld_at=') && !c.startsWith('bld_at=;'))).toBe(false);
    expect((await device.get('/api/v1/me')).status).toBe(401);

    const verify = await device.post('/api/v1/auth/mfa/verify', { code: codeAt(secret) });
    expect(verify.status).toBe(200);
    expect(verify.body.data.email).toBe(email);
    expect((await device.get('/api/v1/me')).status).toBe(200);

    // Single use: the same challenge cannot be replayed.
    const again = await device.post('/api/v1/auth/mfa/verify', { code: codeAt(secret, 1) });
    expect(again.status).toBe(400);
    expect(again.body.error.code).toBe('MFA_CHALLENGE_EXPIRED');
  });

  it('a code cannot be used twice (replay), even on a new challenge', async () => {
    const { client, email } = await signedInUser();
    const { secret } = await enrol(client);
    const code = codeAt(secret);
    const first = await passwordStep(email);
    expect((await first.client.post('/api/v1/auth/mfa/verify', { code })).status).toBe(200);
    const second = await passwordStep(email);
    const replay = await second.client.post('/api/v1/auth/mfa/verify', { code });
    expect(replay.body.error.code).toBe('INVALID_MFA_CODE');
  });

  it('recovery codes work once each', async () => {
    const { client, email } = await signedInUser();
    const { codes } = await enrol(client);
    const first = await passwordStep(email);
    const ok = await first.client.post('/api/v1/auth/mfa/verify', {
      recoveryCode: codes[0]!.toUpperCase(),
    });
    expect(ok.status).toBe(200);
    expect((await first.client.get('/api/v1/me/mfa')).body.data.recoveryCodesRemaining).toBe(9);

    const second = await passwordStep(email);
    const reused = await second.client.post('/api/v1/auth/mfa/verify', { recoveryCode: codes[0] });
    expect(reused.body.error.code).toBe('INVALID_MFA_CODE');
  });

  it(`a challenge allows ${MFA_CHALLENGE_MAX_ATTEMPTS} wrong codes, and failures are logged`, async () => {
    const { client, email } = await signedInUser();
    const { secret } = await enrol(client);
    const { client: device } = await passwordStep(email);
    for (let i = 1; i < MFA_CHALLENGE_MAX_ATTEMPTS; i += 1) {
      const res = await device.post('/api/v1/auth/mfa/verify', { code: '000000' });
      expect(res.body.error.code).toBe('INVALID_MFA_CODE');
    }
    const last = await device.post('/api/v1/auth/mfa/verify', { code: '000000' });
    expect(last.body.error.code).toBe('MFA_CHALLENGE_EXPIRED');
    // Even the right code is refused now: the challenge is used up.
    const late = await device.post('/api/v1/auth/mfa/verify', { code: codeAt(secret) });
    expect(late.body.error.code).toBe('MFA_CHALLENGE_EXPIRED');

    const user = await testPrisma().user.findUniqueOrThrow({
      where: { email },
      select: { id: true },
    });
    const failures = await ownerPrisma().securityEvent.count({
      where: { userId: user.id, type: 'MFA_FAILED' },
    });
    expect(failures).toBe(MFA_CHALLENGE_MAX_ATTEMPTS);
  });

  it('verify without a challenge cookie is refused', async () => {
    const client = await new BrowserClient(ctx.app).init();
    const res = await client.post('/api/v1/auth/mfa/verify', { code: '123456' });
    expect(res.body.error.code).toBe('MFA_CHALLENGE_EXPIRED');
  });

  it('turning it off needs the password AND a current code', async () => {
    const { client, email } = await signedInUser();
    const { secret } = await enrol(client);
    const wrongPassword = await client.post('/api/v1/me/mfa/disable', {
      password: 'not the password',
      code: codeAt(secret),
    });
    expect(wrongPassword.status).toBe(422);
    const wrongCode = await client.post('/api/v1/me/mfa/disable', {
      password: PASSWORD,
      code: '000000',
    });
    expect(wrongCode.body.error.code).toBe('INVALID_MFA_CODE');

    const off = await client.post('/api/v1/me/mfa/disable', {
      password: PASSWORD,
      code: codeAt(secret, 1),
    });
    expect(off.status).toBe(204);
    expect((await client.get('/api/v1/me/mfa')).body.data).toMatchObject({
      enabled: false,
      recoveryCodesRemaining: 0,
    });
    // Next sign-in needs only the password again.
    const { res } = await passwordStep(email);
    expect(res.body.data.email).toBe(email);
  });

  it('regenerating recovery codes replaces the old ones', async () => {
    const { client, email } = await signedInUser();
    const { secret, codes } = await enrol(client);
    const res = await client.post('/api/v1/me/mfa/recovery-codes', {
      password: PASSWORD,
      code: codeAt(secret),
    });
    expect(res.status).toBe(200);
    const fresh = (res.body.data as RecoveryCodesDto).codes;
    expect(fresh).toHaveLength(10);
    const { client: device } = await passwordStep(email);
    const old = await device.post('/api/v1/auth/mfa/verify', { recoveryCode: codes[1] });
    expect(old.body.error.code).toBe('INVALID_MFA_CODE');
    const ok = await device.post('/api/v1/auth/mfa/verify', { recoveryCode: fresh[0] });
    expect(ok.status).toBe(200);
  });
});
