import { afterAll, describe, expect, it } from 'vitest';
import { ErrorCode } from '@buildora/shared';
import { AppError } from '../../../shared/errors/app-error.js';
import type { RequestMeta } from '../../../shared/request-meta.js';
import { createUser, disconnectTestClients, testPrisma } from '../../../test/db.js';
import { hasTestDatabase, silentLogger, testConfig } from '../../../test/helpers.js';
import { createEmailService, memoryTransport } from '../../email/email.service.js';
import { createSecurityEventsService } from '../../security-events/security-events.service.js';
import { createMfaService, MFA_CHALLENGE_MAX_ATTEMPTS } from '../mfa.service.js';
import { base32Decode, hotp, timeStep } from '../totp.js';

const meta: RequestMeta = {
  ip: '127.0.0.1',
  userAgent: 'vitest',
  requestId: null,
  method: 'POST',
  path: '/api/v1/auth/mfa/verify',
};

/** SEC-AUTH: the per-challenge attempt limit must hold under parallel guessing. */
describe.skipIf(!hasTestDatabase)('MFA challenge attempt limit (review)', () => {
  afterAll(async () => {
    await disconnectTestClients();
  });

  it('parallel wrong codes cannot exceed the attempt limit of one challenge', async () => {
    const prisma = testPrisma();
    const mfa = createMfaService({
      prisma,
      config: testConfig(),
      email: createEmailService(memoryTransport(), 'test@buildora.local', silentLogger),
      securityEvents: createSecurityEventsService(prisma, silentLogger),
    });
    const user = await createUser('Parallel Guesser');
    const { secret } = await mfa.beginSetup(user.id);
    const valid = hotp(base32Decode(secret), timeStep(Date.now()) - 1);
    await mfa.confirmSetup(user.id, valid, meta);

    // A code that is certainly wrong for every step in the drift window.
    const now = timeStep(Date.now());
    const window = [-2, -1, 0, 1, 2].map((d) => hotp(base32Decode(secret), now + d));
    let wrong = '000000';
    while (window.includes(wrong)) wrong = String(Number(wrong) + 1).padStart(6, '0');

    const token = await mfa.createChallenge(user.id, meta);
    const results = await Promise.allSettled(
      Array.from({ length: 12 }, () => mfa.verifyChallenge(token, { code: wrong }, meta)),
    );
    const codes = results.map((r) =>
      r.status === 'rejected' && r.reason instanceof AppError ? r.reason.code : 'other',
    );
    // Every guess fails; at most MAX of them were actually checked against the secret.
    expect(
      codes.every((c) => c === ErrorCode.INVALID_MFA_CODE || c === ErrorCode.MFA_CHALLENGE_EXPIRED),
    ).toBe(true);
    expect(codes.filter((c) => c === ErrorCode.INVALID_MFA_CODE).length).toBeLessThan(
      MFA_CHALLENGE_MAX_ATTEMPTS,
    );

    const challenge = await prisma.mfaChallenge.findFirstOrThrow({
      where: { userId: user.id },
      select: { attempts: true },
    });
    // Regression: the read-then-increment let all 12 parallel guesses through.
    expect(challenge.attempts).toBe(MFA_CHALLENGE_MAX_ATTEMPTS);
  });
});
