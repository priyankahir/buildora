import {
  ErrorCode,
  type LoginInput,
  type MeDto,
  type MfaVerifyInput,
  type RegisterInput,
  type SessionDto,
  type UpdateProfileInput,
} from '@buildora/shared';
import type { AppConfig } from '../../config/env.js';
import { isUniqueViolation } from '../../database/errors.js';
import type { PrismaClient } from '../../database/prisma.js';
import { withInvitationToken } from '../../database/tenant.js';
import { AppError, NotFoundError } from '../../shared/errors/app-error.js';
import { uuidv7 } from '../../shared/ids.js';
import type { Logger } from '../../shared/logger.js';
import type { RequestMeta } from '../../shared/request-meta.js';
import type { EmailService } from '../email/email.service.js';
import {
  existingAccountMessage,
  passwordChangedMessage,
  resetPasswordMessage,
  verifyEmailMessage,
} from '../email/templates.js';
import type { SecurityEventsService } from '../security-events/security-events.service.js';
import type { MfaService } from '../mfa/mfa.service.js';
import { LOCKOUT_MINUTES, LOCKOUT_THRESHOLD } from './lockout.js';
import { getDummyHash, hashPassword, needsRehash, verifyPassword } from './password.js';
import { randomToken, sha256Hex, signAccessToken } from './tokens.js';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
export { LOCKOUT_THRESHOLD };
const VERIFY_TTL = DAY;
const RESET_TTL = 30 * MINUTE;
/** Two tabs refreshing at the same moment present the same token; tolerate that briefly. */
const REFRESH_REUSE_GRACE_MS = 15_000;

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
  sessionId: string;
}

const invalidCredentials = () =>
  new AppError(ErrorCode.INVALID_CREDENTIALS, 'Invalid email or password.');
const invalidLink = () =>
  new AppError(ErrorCode.INVALID_OR_EXPIRED_LINK, 'This link is invalid or has expired.');
const signInAgain = () => new AppError(ErrorCode.UNAUTHENTICATED, 'Please sign in again.');

export interface AuthServiceDeps {
  prisma: PrismaClient;
  config: AppConfig;
  email: EmailService;
  securityEvents: SecurityEventsService;
  mfa: MfaService;
  logger: Logger;
}

export type LoginResult =
  | { kind: 'session'; me: MeDto; tokens: IssuedTokens }
  /** Password correct, two-factor code still needed. The token goes in an HttpOnly cookie. */
  | { kind: 'mfa'; challengeToken: string };

export function createAuthService({ prisma, config, email, securityEvents, mfa }: AuthServiceDeps) {
  const auth = config.auth;
  const link = (path: string, token: string) =>
    `${config.appOrigin}${path}?token=${encodeURIComponent(token)}`;

  async function issueSession(userId: string, meta: RequestMeta): Promise<IssuedTokens> {
    const sessionId = uuidv7();
    const refreshToken = randomToken();
    const now = Date.now();
    await prisma.$transaction([
      prisma.userSession.create({
        data: {
          id: sessionId,
          userId,
          expiresAt: new Date(now + auth.sessionAbsoluteDays * DAY),
          ip: meta.ip,
          userAgent: meta.userAgent,
        },
        select: { id: true },
      }),
      prisma.refreshToken.create({
        data: {
          sessionId,
          tokenHash: sha256Hex(refreshToken),
          expiresAt: new Date(now + auth.refreshTokenTtlDays * DAY),
        },
        select: { id: true },
      }),
    ]);
    const accessToken = await signAccessToken({ userId, sessionId }, auth);
    return { accessToken, refreshToken, sessionId };
  }

  async function toMeDto(userId: string): Promise<MeDto> {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        fullName: true,
        phone: true,
        emailVerifiedAt: true,
        lastOrganizationId: true,
        mfaEnabled: true,
        createdAt: true,
      },
    });
    if (!user) throw signInAgain();
    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      phone: user.phone,
      emailVerified: user.emailVerifiedAt !== null,
      mfaEnabled: user.mfaEnabled,
      lastOrganizationId: user.lastOrganizationId,
      createdAt: user.createdAt.toISOString(),
    };
  }

  /** Every factor passed: reset the failure counter and open a session. */
  async function finishLogin(
    userId: string,
    meta: RequestMeta,
    usedMfa: boolean,
  ): Promise<{ me: MeDto; tokens: IssuedTokens }> {
    await prisma.user.update({
      where: { id: userId },
      data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() },
      select: { id: true },
    });
    const tokens = await issueSession(userId, meta);
    await securityEvents.record(meta, {
      type: 'LOGIN_SUCCEEDED',
      userId,
      metadata: { mfa: usedMfa },
    });
    return { tokens, me: await toMeDto(userId) };
  }

  async function sendVerification(user: { id: string; email: string; fullName: string }) {
    const token = randomToken();
    await prisma.emailVerificationToken.create({
      data: {
        userId: user.id,
        tokenHash: sha256Hex(token),
        expiresAt: new Date(Date.now() + VERIFY_TTL),
      },
      select: { id: true },
    });
    await email.send(verifyEmailMessage(user.email, user.fullName, link('/verify-email', token)));
  }

  /** True when the invitation token is valid and addressed to this email. */
  async function invitationProvesEmail(invitationToken: string | undefined, emailAddress: string) {
    if (!invitationToken) return false;
    const invitation = await withInvitationToken(prisma, sha256Hex(invitationToken), (tx) =>
      tx.organizationInvitation.findFirst({
        where: { acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
        select: { email: true },
      }),
    );
    return invitation?.email.toLowerCase() === emailAddress.toLowerCase();
  }

  return {
    /**
     * Always answers the same way (no account enumeration). Existing accounts get a
     * "you already have an account" email instead of a second account.
     */
    async register(input: RegisterInput): Promise<void> {
      const existing = await prisma.user.findUnique({
        where: { email: input.email },
        select: { id: true },
      });
      // Hash in both branches so response time does not reveal whether the email exists.
      const passwordHash = await hashPassword(input.password);
      if (existing) {
        await email.send(
          existingAccountMessage(
            input.email,
            `${config.appOrigin}/login`,
            `${config.appOrigin}/forgot-password`,
          ),
        );
        return;
      }
      const verified = await invitationProvesEmail(input.invitationToken, input.email);
      try {
        const user = await prisma.user.create({
          data: {
            email: input.email,
            fullName: input.fullName,
            passwordHash,
            emailVerifiedAt: verified ? new Date() : null,
          },
          select: { id: true, email: true, fullName: true },
        });
        if (!verified) await sendVerification(user);
      } catch (err) {
        if (isUniqueViolation(err, 'email')) return; // concurrent registration: same generic answer
        throw err;
      }
    },

    async verifyEmail(token: string): Promise<void> {
      const now = new Date();
      const row = await prisma.emailVerificationToken.findUnique({
        where: { tokenHash: sha256Hex(token) },
        select: { id: true, userId: true, usedAt: true, expiresAt: true },
      });
      if (!row || row.usedAt || row.expiresAt <= now) throw invalidLink();
      await prisma.$transaction([
        prisma.emailVerificationToken.updateMany({
          where: { userId: row.userId, usedAt: null },
          data: { usedAt: now },
        }),
        prisma.user.updateMany({
          where: { id: row.userId, emailVerifiedAt: null },
          data: { emailVerifiedAt: now },
        }),
      ]);
    },

    async resendVerification(emailAddress: string): Promise<void> {
      const user = await prisma.user.findUnique({
        where: { email: emailAddress },
        select: { id: true, email: true, fullName: true, emailVerifiedAt: true, status: true },
      });
      if (!user || user.emailVerifiedAt || user.status !== 'ACTIVE') return; // generic answer
      await sendVerification(user);
    },

    async login(input: LoginInput, meta: RequestMeta): Promise<LoginResult> {
      const user = await prisma.user.findUnique({
        where: { email: input.email },
        select: {
          id: true,
          email: true,
          fullName: true,
          passwordHash: true,
          status: true,
          failedLoginCount: true,
          lockedUntil: true,
          emailVerifiedAt: true,
          lastOrganizationId: true,
          mfaEnabled: true,
        },
      });
      if (!user?.passwordHash) {
        await verifyPassword(await getDummyHash(), input.password); // equalise timing
        throw invalidCredentials();
      }
      const now = new Date();
      if (user.lockedUntil && user.lockedUntil > now) {
        await verifyPassword(await getDummyHash(), input.password);
        await securityEvents.record(meta, { type: 'LOGIN_LOCKED_OUT', userId: user.id });
        throw invalidCredentials(); // same answer: do not reveal the lock to a guesser
      }
      const valid = await verifyPassword(user.passwordHash, input.password);
      if (!valid || user.status !== 'ACTIVE') {
        // Atomic increment: parallel wrong passwords are all counted (no lost updates).
        const { failedLoginCount: failures } = await prisma.user.update({
          where: { id: user.id },
          data: { failedLoginCount: { increment: 1 } },
          select: { failedLoginCount: true },
        });
        const lock = failures >= LOCKOUT_THRESHOLD;
        if (lock) {
          await prisma.user.update({
            where: { id: user.id },
            data: {
              failedLoginCount: 0,
              lockedUntil: new Date(now.getTime() + LOCKOUT_MINUTES * MINUTE),
            },
            select: { id: true },
          });
        }
        await securityEvents.record(meta, {
          type: lock ? 'LOGIN_LOCKED_OUT' : 'LOGIN_FAILED',
          userId: user.id,
          metadata: { failures },
        });
        throw invalidCredentials();
      }

      if (needsRehash(user.passwordHash)) {
        await prisma.user.update({
          where: { id: user.id },
          data: { passwordHash: await hashPassword(input.password) },
          select: { id: true },
        });
      }
      if (user.mfaEnabled) {
        // The failure counter is NOT reset yet: wrong codes keep counting towards lockout.
        return { kind: 'mfa', challengeToken: await mfa.createChallenge(user.id, meta) };
      }
      return { kind: 'session', ...(await finishLogin(user.id, meta, false)) };
    },

    /** Second sign-in step: authenticator or recovery code, then the session. */
    async completeMfaLogin(
      challengeToken: string,
      input: MfaVerifyInput,
      meta: RequestMeta,
    ): Promise<{ me: MeDto; tokens: IssuedTokens }> {
      const userId = await mfa.verifyChallenge(challengeToken, input, meta);
      return finishLogin(userId, meta, true);
    },

    /**
     * Rotate the refresh token. A token that was already used is treated as stolen:
     * the whole session is revoked (docs/SECURITY.md §2, test SES-03).
     */
    async refresh(refreshToken: string, meta: RequestMeta): Promise<IssuedTokens> {
      const now = new Date();
      const row = await prisma.refreshToken.findUnique({
        where: { tokenHash: sha256Hex(refreshToken) },
        select: {
          id: true,
          usedAt: true,
          expiresAt: true,
          session: {
            select: {
              id: true,
              userId: true,
              revokedAt: true,
              expiresAt: true,
              user: { select: { status: true } },
            },
          },
        },
      });
      if (!row) throw signInAgain();
      const { session } = row;
      if (
        session.revokedAt ||
        session.expiresAt <= now ||
        row.expiresAt <= now ||
        session.user.status !== 'ACTIVE'
      ) {
        throw signInAgain();
      }

      if (row.usedAt) {
        const concurrent = now.getTime() - row.usedAt.getTime() < REFRESH_REUSE_GRACE_MS;
        if (!concurrent) {
          await prisma.userSession.update({
            where: { id: session.id },
            data: { revokedAt: now, revokeReason: 'refresh_token_reuse' },
            select: { id: true },
          });
          await securityEvents.record(meta, {
            type: 'REFRESH_TOKEN_REUSE',
            userId: session.userId,
          });
          throw signInAgain();
        }
      }

      const newToken = randomToken();
      const newId = uuidv7();
      const rotated = await prisma.$transaction(async (tx) => {
        // Conditional update: only one concurrent request can consume a fresh token.
        if (!row.usedAt) {
          const consumed = await tx.refreshToken.updateMany({
            where: { id: row.id, usedAt: null },
            data: { usedAt: now, replacedById: newId },
          });
          if (consumed.count !== 1) return false;
        }
        await tx.refreshToken.create({
          data: {
            id: newId,
            sessionId: session.id,
            tokenHash: sha256Hex(newToken),
            expiresAt: new Date(now.getTime() + auth.refreshTokenTtlDays * DAY),
          },
          select: { id: true },
        });
        await tx.userSession.update({
          where: { id: session.id },
          data: { lastSeenAt: now },
          select: { id: true },
        });
        return true;
      });
      if (!rotated) throw signInAgain();

      const accessToken = await signAccessToken(
        { userId: session.userId, sessionId: session.id },
        auth,
      );
      return { accessToken, refreshToken: newToken, sessionId: session.id };
    },

    async logout(input: {
      sessionId?: string | undefined;
      refreshToken?: string | undefined;
    }): Promise<void> {
      let sessionId = input.sessionId;
      if (!sessionId && input.refreshToken) {
        const row = await prisma.refreshToken.findUnique({
          where: { tokenHash: sha256Hex(input.refreshToken) },
          select: { sessionId: true },
        });
        sessionId = row?.sessionId;
      }
      if (!sessionId) return;
      await prisma.userSession.updateMany({
        where: { id: sessionId, revokedAt: null },
        data: { revokedAt: new Date(), revokeReason: 'logout' },
      });
    },

    async forgotPassword(emailAddress: string): Promise<void> {
      const user = await prisma.user.findUnique({
        where: { email: emailAddress },
        select: { id: true, email: true, fullName: true, status: true },
      });
      if (!user || user.status !== 'ACTIVE') return; // generic answer
      const token = randomToken();
      await prisma.passwordResetToken.create({
        data: {
          userId: user.id,
          tokenHash: sha256Hex(token),
          expiresAt: new Date(Date.now() + RESET_TTL),
        },
        select: { id: true },
      });
      await email.send(
        resetPasswordMessage(user.email, user.fullName, link('/reset-password', token)),
      );
    },

    /** Reset signs out EVERY device: whoever had the old password loses access. */
    async resetPassword(token: string, password: string, meta: RequestMeta): Promise<void> {
      const now = new Date();
      const row = await prisma.passwordResetToken.findUnique({
        where: { tokenHash: sha256Hex(token) },
        select: {
          userId: true,
          usedAt: true,
          expiresAt: true,
          user: { select: { email: true, fullName: true, status: true } },
        },
      });
      if (!row || row.usedAt || row.expiresAt <= now || row.user.status !== 'ACTIVE')
        throw invalidLink();
      const passwordHash = await hashPassword(password);
      await prisma.$transaction(async (tx) => {
        // Claim THIS link atomically first: the same link used twice at once works once.
        const claimed = await tx.passwordResetToken.updateMany({
          where: { tokenHash: sha256Hex(token), usedAt: null, expiresAt: { gt: now } },
          data: { usedAt: now },
        });
        if (claimed.count !== 1) throw invalidLink();
        // Any other outstanding reset links for this user stop working too.
        await tx.passwordResetToken.updateMany({
          where: { userId: row.userId, usedAt: null },
          data: { usedAt: now },
        });
        await tx.user.update({
          where: { id: row.userId },
          // The link proved control of the mailbox, so the email counts as verified.
          data: { passwordHash, failedLoginCount: 0, lockedUntil: null, emailVerifiedAt: now },
          select: { id: true },
        });
        await tx.userSession.updateMany({
          where: { userId: row.userId, revokedAt: null },
          data: { revokedAt: now, revokeReason: 'password_reset' },
        });
      });
      await securityEvents.record(meta, { type: 'PASSWORD_RESET', userId: row.userId });
      await email.send(passwordChangedMessage(row.user.email, row.user.fullName));
    },

    /** Change password while signed in; other devices are signed out. */
    async changePassword(
      userId: string,
      currentSessionId: string | null,
      input: { currentPassword: string; newPassword: string },
      meta: RequestMeta,
    ): Promise<void> {
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { passwordHash: true, email: true, fullName: true },
      });
      if (
        !user?.passwordHash ||
        !(await verifyPassword(user.passwordHash, input.currentPassword))
      ) {
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'Some fields are invalid.', {
          details: [{ field: 'currentPassword', message: 'Current password is incorrect' }],
        });
      }
      const now = new Date();
      await prisma.$transaction([
        prisma.user.update({
          where: { id: userId },
          data: { passwordHash: await hashPassword(input.newPassword) },
          select: { id: true },
        }),
        prisma.userSession.updateMany({
          where: {
            userId,
            revokedAt: null,
            ...(currentSessionId ? { id: { not: currentSessionId } } : {}),
          },
          data: { revokedAt: now, revokeReason: 'password_changed' },
        }),
      ]);
      await securityEvents.record(meta, { type: 'PASSWORD_CHANGED', userId });
      await email.send(passwordChangedMessage(user.email, user.fullName));
    },

    async getMe(userId: string): Promise<MeDto> {
      return toMeDto(userId);
    },

    /**
     * The signed-in user edits their own name and phone. `userId` always comes from the
     * session, never from the request body; email changes are not supported here.
     */
    async updateProfile(userId: string, input: UpdateProfileInput): Promise<MeDto> {
      const { count } = await prisma.user.updateMany({
        where: { id: userId },
        data: {
          fullName: input.fullName,
          ...(input.phone !== undefined ? { phone: input.phone } : {}),
        },
      });
      if (count === 0) throw signInAgain();
      return toMeDto(userId);
    },

    async listSessions(userId: string, currentSessionId: string | null): Promise<SessionDto[]> {
      const sessions = await prisma.userSession.findMany({
        where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
        select: { id: true, createdAt: true, lastSeenAt: true, ip: true, userAgent: true },
        orderBy: { lastSeenAt: 'desc' },
        take: 50,
      });
      return sessions.map((s) => ({
        id: s.id,
        createdAt: s.createdAt.toISOString(),
        lastSeenAt: s.lastSeenAt.toISOString(),
        ip: s.ip,
        userAgent: s.userAgent,
        current: s.id === currentSessionId,
      }));
    },

    async revokeSession(userId: string, sessionId: string, meta: RequestMeta): Promise<void> {
      const result = await prisma.userSession.updateMany({
        where: { id: sessionId, userId, revokedAt: null },
        data: { revokedAt: new Date(), revokeReason: 'user_revoked' },
      });
      if (result.count === 0) throw new NotFoundError('Session not found.');
      await securityEvents.record(meta, {
        type: 'SESSION_REVOKED',
        userId,
        metadata: { sessionId },
      });
    },

    async revokeOtherSessions(userId: string, currentSessionId: string | null): Promise<number> {
      const result = await prisma.userSession.updateMany({
        where: {
          userId,
          revokedAt: null,
          ...(currentSessionId ? { id: { not: currentSessionId } } : {}),
        },
        data: { revokedAt: new Date(), revokeReason: 'user_revoked_others' },
      });
      return result.count;
    },
  };
}

export type AuthService = ReturnType<typeof createAuthService>;
