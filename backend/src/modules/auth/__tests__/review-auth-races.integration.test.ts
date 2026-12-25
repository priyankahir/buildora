import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { uuidv7 } from '../../../shared/ids.js';
import { BrowserClient, buildAuthTestApp, tokenFromMail } from '../../../test/auth-client.js';
import { disconnectTestClients, testPrisma } from '../../../test/db.js';
import { hasTestDatabase } from '../../../test/helpers.js';

const PASSWORD = 'correct horse battery staple';

/** Concurrency: counters and single-use links must hold under parallel requests. */
describe.skipIf(!hasTestDatabase)('auth races', () => {
  let ctx: ReturnType<typeof buildAuthTestApp>;
  beforeAll(() => {
    ctx = buildAuthTestApp();
  });
  afterAll(async () => {
    await disconnectTestClients();
  });

  async function registered() {
    const email = `race-${uuidv7().slice(-12)}@test.buildora.local`;
    const client = await new BrowserClient(ctx.app).init();
    await client.post('/api/v1/auth/register', {
      fullName: 'Race Tester',
      email,
      password: PASSWORD,
    });
    await client.post('/api/v1/auth/email/verify', { token: tokenFromMail(ctx.mailbox, email) });
    return { client, email };
  }

  it('parallel wrong passwords are all counted towards lockout', async () => {
    const { client, email } = await registered();
    await Promise.all(
      Array.from({ length: 6 }, () =>
        client.post('/api/v1/auth/login', { email, password: 'wrong password!!' }),
      ),
    );
    const user = await testPrisma().user.findUniqueOrThrow({
      where: { email },
      select: { failedLoginCount: true },
    });
    expect(user.failedLoginCount).toBe(6);
  });

  it('a password-reset link used twice at the same moment works only once', async () => {
    const { client, email } = await registered();
    await client.post('/api/v1/auth/password/forgot', { email });
    const token = tokenFromMail(ctx.mailbox, email);
    const results = await Promise.all([
      client.post('/api/v1/auth/password/reset', { token, password: 'first new password 1' }),
      client.post('/api/v1/auth/password/reset', { token, password: 'second new password 2' }),
    ]);
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([204, 400]);
  });
});
