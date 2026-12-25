import { ErrorCode } from '@buildora/shared';
import type { AppConfig } from '../../config/env.js';
import type { PrismaClient } from '../../database/prisma.js';
import type { Authenticator } from '../../middlewares/authenticate.js';
import { AppError } from '../../shared/errors/app-error.js';
import type { Logger } from '../../shared/logger.js';
import { cookieNames, readCookie } from './cookies.js';
import { verifyAccessToken } from './tokens.js';

const LAST_SEEN_RESOLUTION_MS = 5 * 60_000;

/**
 * Production authenticator: access-token cookie → verified JWT → live session.
 *
 * The session row is checked on EVERY request (one primary-key lookup), so logout,
 * "sign out other devices", password reset and refresh-token-reuse revocation take
 * effect immediately rather than when the 10-minute access token expires.
 */
export function sessionAuthenticator(
  prisma: PrismaClient,
  config: AppConfig,
  logger: Logger,
): Authenticator {
  const names = cookieNames(config.auth);
  return async (req) => {
    const token = readCookie(req, names.access);
    if (!token) return null;

    const result = await verifyAccessToken(token, config.auth);
    if (!result.ok) {
      if (result.reason === 'expired') {
        throw new AppError(ErrorCode.TOKEN_EXPIRED, 'Your session needs refreshing.');
      }
      return null;
    }

    const { userId, sessionId } = result.claims;
    const session = await prisma.userSession.findUnique({
      where: { id: sessionId },
      select: {
        userId: true,
        revokedAt: true,
        expiresAt: true,
        lastSeenAt: true,
        user: { select: { status: true, mfaEnabled: true } },
      },
    });
    const now = Date.now();
    if (
      !session ||
      session.userId !== userId ||
      session.revokedAt !== null ||
      session.expiresAt.getTime() <= now ||
      session.user.status !== 'ACTIVE'
    ) {
      return null;
    }

    // Keep "last active" roughly current without a write on every request.
    if (now - session.lastSeenAt.getTime() > LAST_SEEN_RESOLUTION_MS) {
      prisma.userSession
        .update({
          where: { id: sessionId },
          data: { lastSeenAt: new Date(now) },
          select: { id: true },
        })
        .catch((err: unknown) => {
          logger.warn({ err }, 'Could not update session last-seen time');
        });
    }
    return { userId, sessionId, mfaEnabled: session.user.mfaEnabled };
  };
}
