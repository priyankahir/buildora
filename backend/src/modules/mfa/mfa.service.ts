import { randomInt } from 'node:crypto';
import {
  ErrorCode,
  RECOVERY_CODE_COUNT,
  type MfaSetupDto,
  type MfaStatusDto,
  type MfaVerifyInput,
  type RecoveryCodesDto,
} from '@buildora/shared';
import type { AppConfig } from '../../config/env.js';
import type { PrismaClient } from '../../database/prisma.js';
import { AppError } from '../../shared/errors/app-error.js';
import type { RequestMeta } from '../../shared/request-meta.js';
import { createSecretBox } from '../../shared/secret-box.js';
import { LOCKOUT_MINUTES, LOCKOUT_THRESHOLD } from '../auth/lockout.js';
import { verifyPassword } from '../auth/password.js';
import { randomToken, sha256Hex } from '../auth/tokens.js';
import type { EmailService } from '../email/email.service.js';
import { mfaChangedMessage } from '../email/templates.js';
import type { SecurityEventsService } from '../security-events/security-events.service.js';
import { generateTotpSecret, otpauthUri, verifyTotp } from './totp.js';

export const MFA_CHALLENGE_TTL_MS = 5 * 60_000;
export const MFA_CHALLENGE_MAX_ATTEMPTS = 5;
/** No 0/o, 1/l/i: easy to read from paper. */
const RECOVERY_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

const invalidCode = () =>
  new AppError(ErrorCode.INVALID_MFA_CODE, 'That code is not valid. Try again.');
const challengeExpired = () =>
  new AppError(ErrorCode.MFA_CHALLENGE_EXPIRED, 'Your sign-in expired. Please sign in again.');

/** Normalised form used for hashing: lowercase, no dash. */
function normaliseRecoveryCode(code: string): string {
  return code.trim().toLowerCase().replace(/-/g, '');
}

function newRecoveryCodes(): { codes: string[]; hashes: string[] } {
  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, () => {
    const chars = Array.from(
      { length: 10 },
      () => RECOVERY_ALPHABET[randomInt(RECOVERY_ALPHABET.length)],
    ).join('');
    return `${chars.slice(0, 5)}-${chars.slice(5)}`;
  });
  return { codes, hashes: codes.map((c) => sha256Hex(normaliseRecoveryCode(c))) };
}

export interface MfaServiceDeps {
  prisma: PrismaClient;
  config: AppConfig;
  email: EmailService;
  securityEvents: SecurityEventsService;
}

/**
 * Two-factor authentication with an authenticator app (TOTP) plus single-use
 * recovery codes (docs/SECURITY.md §2).
 */
export function createMfaService({ prisma, config, email, securityEvents }: MfaServiceDeps) {
  const box = createSecretBox(config.mfa.encryptionKey);

  /** Check a code against the user's CONFIRMED factor; a code works only once. */
  async function checkTotp(userId: string, code: string): Promise<boolean> {
    const factor = await prisma.userMfaFactor.findUnique({
      where: { userId },
      select: { id: true, secretEncrypted: true, confirmedAt: true, lastUsedStep: true },
    });
    if (!factor?.confirmedAt) return false;
    const step = verifyTotp(box.decrypt(factor.secretEncrypted), code, {
      lastUsedStep: factor.lastUsedStep === null ? null : Number(factor.lastUsedStep),
    });
    if (step === null) return false;
    // Atomic replay protection: two requests with the same code cannot both win.
    const claimed = await prisma.userMfaFactor.updateMany({
      where: {
        id: factor.id,
        OR: [{ lastUsedStep: null }, { lastUsedStep: { lt: BigInt(step) } }],
      },
      data: { lastUsedStep: BigInt(step) },
    });
    return claimed.count === 1;
  }

  async function consumeRecoveryCode(userId: string, code: string): Promise<boolean> {
    const used = await prisma.userRecoveryCode.updateMany({
      where: { userId, codeHash: sha256Hex(normaliseRecoveryCode(code)), usedAt: null },
      data: { usedAt: new Date() },
    });
    return used.count === 1;
  }

  /** Password + current code: required to weaken or reset two-factor protection. */
  async function assertPasswordAndCode(userId: string, password: string, code: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { passwordHash: true, mfaEnabled: true, email: true, fullName: true },
    });
    if (!user?.mfaEnabled) {
      throw new AppError(ErrorCode.CONFLICT, 'Two-factor authentication is not turned on.');
    }
    if (!user.passwordHash || !(await verifyPassword(user.passwordHash, password))) {
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'Some fields are invalid.', {
        details: [{ field: 'password', message: 'Password is incorrect' }],
      });
    }
    if (!(await checkTotp(userId, code))) throw invalidCode();
    return user;
  }

  /** Lock the account after too many wrong passwords/codes (shared counter). */
  async function countFailure(userId: string): Promise<void> {
    const user = await prisma.user.update({
      where: { id: userId },
      data: { failedLoginCount: { increment: 1 } },
      select: { failedLoginCount: true },
    });
    if (user.failedLoginCount >= LOCKOUT_THRESHOLD) {
      await prisma.user.update({
        where: { id: userId },
        data: { failedLoginCount: 0, lockedUntil: new Date(Date.now() + LOCKOUT_MINUTES * 60_000) },
        select: { id: true },
      });
    }
  }

  return {
    async status(userId: string): Promise<MfaStatusDto> {
      const [factor, remaining] = await Promise.all([
        prisma.userMfaFactor.findUnique({ where: { userId }, select: { confirmedAt: true } }),
        prisma.userRecoveryCode.count({ where: { userId, usedAt: null } }),
      ]);
      const enabledAt = factor?.confirmedAt ?? null;
      return {
        enabled: enabledAt !== null,
        enabledAt: enabledAt?.toISOString() ?? null,
        recoveryCodesRemaining: enabledAt ? remaining : 0,
      };
    },

    /** Step 1 of enrolment: a fresh secret for the QR code (replaces any unfinished one). */
    async beginSetup(userId: string): Promise<MfaSetupDto> {
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { email: true, mfaEnabled: true },
      });
      if (!user) throw new AppError(ErrorCode.UNAUTHENTICATED, 'Please sign in again.');
      if (user.mfaEnabled) {
        throw new AppError(ErrorCode.CONFLICT, 'Two-factor authentication is already on.');
      }
      const secret = generateTotpSecret();
      const secretEncrypted = box.encrypt(secret);
      await prisma.userMfaFactor.upsert({
        where: { userId },
        create: { userId, secretEncrypted },
        update: { secretEncrypted, confirmedAt: null, lastUsedStep: null },
        select: { id: true },
      });
      return { secret, otpauthUri: otpauthUri(secret, user.email) };
    },

    /** Step 2: the user proves the app works; MFA turns on and recovery codes are issued. */
    async confirmSetup(userId: string, code: string, meta: RequestMeta): Promise<RecoveryCodesDto> {
      const factor = await prisma.userMfaFactor.findUnique({
        where: { userId },
        select: { id: true, secretEncrypted: true, confirmedAt: true },
      });
      if (!factor || factor.confirmedAt) {
        throw new AppError(ErrorCode.CONFLICT, 'Start the two-factor setup again.');
      }
      const step = verifyTotp(box.decrypt(factor.secretEncrypted), code);
      if (step === null) throw invalidCode();

      const { codes, hashes } = newRecoveryCodes();
      const [, user] = await prisma.$transaction([
        prisma.userMfaFactor.update({
          where: { id: factor.id },
          data: { confirmedAt: new Date(), lastUsedStep: BigInt(step) },
          select: { id: true },
        }),
        prisma.user.update({
          where: { id: userId },
          data: { mfaEnabled: true },
          select: { email: true, fullName: true },
        }),
        prisma.userRecoveryCode.deleteMany({ where: { userId } }),
        prisma.userRecoveryCode.createMany({
          data: hashes.map((codeHash) => ({ userId, codeHash })),
        }),
      ]);
      await securityEvents.record(meta, { type: 'MFA_ENABLED', userId });
      await email.send(mfaChangedMessage(user.email, user.fullName, true));
      return { codes };
    },

    async disable(userId: string, password: string, code: string, meta: RequestMeta) {
      const user = await assertPasswordAndCode(userId, password, code);
      await prisma.$transaction([
        prisma.userRecoveryCode.deleteMany({ where: { userId } }),
        prisma.userMfaFactor.deleteMany({ where: { userId } }),
        prisma.user.update({
          where: { id: userId },
          data: { mfaEnabled: false },
          select: { id: true },
        }),
      ]);
      await securityEvents.record(meta, { type: 'MFA_DISABLED', userId });
      await email.send(mfaChangedMessage(user.email, user.fullName, false));
    },

    async regenerateRecoveryCodes(
      userId: string,
      password: string,
      code: string,
      meta: RequestMeta,
    ): Promise<RecoveryCodesDto> {
      await assertPasswordAndCode(userId, password, code);
      const { codes, hashes } = newRecoveryCodes();
      await prisma.$transaction([
        prisma.userRecoveryCode.deleteMany({ where: { userId } }),
        prisma.userRecoveryCode.createMany({
          data: hashes.map((codeHash) => ({ userId, codeHash })),
        }),
      ]);
      await securityEvents.record(meta, { type: 'MFA_RECOVERY_CODES_REGENERATED', userId });
      return { codes };
    },

    /** After a correct password: the pending second step. Returns the cookie token. */
    async createChallenge(userId: string, meta: RequestMeta): Promise<string> {
      const token = randomToken();
      await prisma.mfaChallenge.create({
        data: {
          userId,
          tokenHash: sha256Hex(token),
          expiresAt: new Date(Date.now() + MFA_CHALLENGE_TTL_MS),
          ip: meta.ip,
          userAgent: meta.userAgent,
        },
        select: { id: true },
      });
      return token;
    },

    /**
     * Second sign-in step. Returns the user id when the code is right. Each challenge
     * allows 5 attempts; wrong codes also count towards the account lockout.
     */
    async verifyChallenge(
      token: string,
      input: MfaVerifyInput,
      meta: RequestMeta,
    ): Promise<string> {
      const challenge = await prisma.mfaChallenge.findUnique({
        where: { tokenHash: sha256Hex(token) },
        select: {
          id: true,
          userId: true,
          expiresAt: true,
          usedAt: true,
          attempts: true,
          user: { select: { status: true, lockedUntil: true } },
        },
      });
      const now = new Date();
      if (
        !challenge ||
        challenge.usedAt ||
        challenge.expiresAt <= now ||
        challenge.attempts >= MFA_CHALLENGE_MAX_ATTEMPTS ||
        challenge.user.status !== 'ACTIVE' ||
        (challenge.user.lockedUntil && challenge.user.lockedUntil > now)
      ) {
        throw challengeExpired();
      }

      // Reserve this attempt atomically BEFORE checking the code. Reading `attempts`
      // and incrementing it afterwards let parallel guesses all pass the limit check.
      const reserved = await prisma.mfaChallenge.updateMany({
        where: {
          id: challenge.id,
          usedAt: null,
          attempts: { lt: MFA_CHALLENGE_MAX_ATTEMPTS },
          expiresAt: { gt: now },
        },
        data: { attempts: { increment: 1 } },
      });
      if (reserved.count !== 1) throw challengeExpired();

      const usingRecovery = Boolean(input.recoveryCode);
      const ok = input.recoveryCode
        ? await consumeRecoveryCode(challenge.userId, input.recoveryCode)
        : input.code
          ? await checkTotp(challenge.userId, input.code)
          : false;

      if (!ok) {
        const updated = await prisma.mfaChallenge.findUniqueOrThrow({
          where: { id: challenge.id },
          select: { attempts: true },
        });
        await countFailure(challenge.userId);
        await securityEvents.record(meta, {
          type: 'MFA_FAILED',
          userId: challenge.userId,
          metadata: { attempts: updated.attempts, recovery: usingRecovery },
        });
        if (updated.attempts >= MFA_CHALLENGE_MAX_ATTEMPTS) throw challengeExpired();
        throw invalidCode();
      }

      // Single use, even under concurrent requests.
      const claimed = await prisma.mfaChallenge.updateMany({
        where: { id: challenge.id, usedAt: null },
        data: { usedAt: now },
      });
      if (claimed.count !== 1) throw challengeExpired();
      if (usingRecovery) {
        await securityEvents.record(meta, {
          type: 'MFA_RECOVERY_CODE_USED',
          userId: challenge.userId,
        });
      }
      return challenge.userId;
    },
  };
}

export type MfaService = ReturnType<typeof createMfaService>;
