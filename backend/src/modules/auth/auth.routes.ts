import { Router, type RequestHandler } from 'express';
import * as yup from 'yup';
import {
  ErrorCode,
  changePasswordSchema,
  emailOnlySchema,
  loginSchema,
  mfaConfirmSchema,
  mfaSensitiveActionSchema,
  mfaVerifySchema,
  registerSchema,
  resetPasswordSchema,
  tokenOnlySchema,
  updateProfileSchema,
  uuidString,
} from '@buildora/shared';
import type { AppConfig } from '../../config/env.js';
import { getAuth, type Authenticator } from '../../middlewares/authenticate.js';
import { validate, validated } from '../../middlewares/validate.js';
import { AppError } from '../../shared/errors/app-error.js';
import { requestMeta } from '../../shared/request-meta.js';
import { MFA_CHALLENGE_TTL_MS, type MfaService } from '../mfa/mfa.service.js';
import type { AuthService } from './auth.service.js';
import {
  clearAuthCookies,
  clearMfaChallengeCookie,
  cookieNames,
  readCookie,
  setAuthCookies,
  setMfaChallengeCookie,
} from './cookies.js';

const GENERIC_EMAIL_SENT =
  'If that email can be used, we have sent a link. Please check your inbox.';

/**
 * /auth — public endpoints (rate-limited and CSRF-protected by app.ts).
 * Responses never reveal whether an email address has an account.
 */
export function authRoutes(
  service: AuthService,
  config: AppConfig,
  authenticator: Authenticator,
): Router {
  const names = cookieNames(config.auth);

  const csrf: RequestHandler = (_req, res) => {
    res
      .set('Cache-Control', 'no-store')
      .json({ data: { csrfToken: res.locals['csrfToken'] as string } });
  };

  const register: RequestHandler = async (req, res) => {
    await service.register(validated(req, 'body', registerSchema));
    res.status(202).json({ data: { message: GENERIC_EMAIL_SENT } });
  };

  const verifyEmail: RequestHandler = async (req, res) => {
    await service.verifyEmail(validated(req, 'body', tokenOnlySchema).token);
    res.json({ data: { verified: true } });
  };

  const resendVerification: RequestHandler = async (req, res) => {
    await service.resendVerification(validated(req, 'body', emailOnlySchema).email);
    res.status(202).json({ data: { message: GENERIC_EMAIL_SENT } });
  };

  const login: RequestHandler = async (req, res) => {
    const result = await service.login(validated(req, 'body', loginSchema), requestMeta(req));
    if (result.kind === 'mfa') {
      // The challenge token never reaches JavaScript: HttpOnly cookie only.
      setMfaChallengeCookie(res, config.auth, result.challengeToken, MFA_CHALLENGE_TTL_MS);
      res.json({ data: { mfaRequired: true } });
      return;
    }
    clearMfaChallengeCookie(res, config.auth);
    setAuthCookies(res, config.auth, result.tokens);
    res.json({ data: result.me });
  };

  const verifyMfa: RequestHandler = async (req, res) => {
    const token = readCookie(req, names.mfa);
    if (!token) {
      throw new AppError(
        ErrorCode.MFA_CHALLENGE_EXPIRED,
        'Your sign-in expired. Please sign in again.',
      );
    }
    try {
      const { me, tokens } = await service.completeMfaLogin(
        token,
        validated(req, 'body', mfaVerifySchema),
        requestMeta(req),
      );
      clearMfaChallengeCookie(res, config.auth);
      setAuthCookies(res, config.auth, tokens);
      res.json({ data: me });
    } catch (error) {
      if (error instanceof AppError && error.code === ErrorCode.MFA_CHALLENGE_EXPIRED) {
        clearMfaChallengeCookie(res, config.auth);
      }
      throw error;
    }
  };

  const refresh: RequestHandler = async (req, res) => {
    const token = readCookie(req, names.refresh);
    try {
      if (!token) throw new AppError(ErrorCode.UNAUTHENTICATED, 'Please sign in again.');
      setAuthCookies(res, config.auth, await service.refresh(token, requestMeta(req)));
      res.status(204).end();
    } catch (error) {
      // Any refresh failure ends the browser session cleanly.
      clearAuthCookies(res, config.auth);
      throw error;
    }
  };

  const logout: RequestHandler = async (req, res) => {
    let sessionId: string | undefined;
    try {
      sessionId = (await authenticator(req))?.sessionId ?? undefined;
    } catch {
      sessionId = undefined; // expired access token: fall back to the refresh token
    }
    await service.logout({ sessionId, refreshToken: readCookie(req, names.refresh) });
    clearAuthCookies(res, config.auth);
    res.status(204).end();
  };

  const forgotPassword: RequestHandler = async (req, res) => {
    await service.forgotPassword(validated(req, 'body', emailOnlySchema).email);
    res.status(202).json({ data: { message: GENERIC_EMAIL_SENT } });
  };

  const resetPassword: RequestHandler = async (req, res) => {
    const { token, password } = validated(req, 'body', resetPasswordSchema);
    await service.resetPassword(token, password, requestMeta(req));
    clearAuthCookies(res, config.auth);
    res.status(204).end();
  };

  const router = Router();
  router.get('/csrf', csrf);
  router.post('/register', validate({ body: registerSchema }), register);
  router.post('/email/verify', validate({ body: tokenOnlySchema }), verifyEmail);
  router.post('/email/resend', validate({ body: emailOnlySchema }), resendVerification);
  router.post('/login', validate({ body: loginSchema }), login);
  router.post('/mfa/verify', validate({ body: mfaVerifySchema }), verifyMfa);
  router.post('/refresh', refresh);
  router.post('/logout', logout);
  router.post('/password/forgot', validate({ body: emailOnlySchema }), forgotPassword);
  router.post('/password/reset', validate({ body: resetPasswordSchema }), resetPassword);
  return router;
}

const sessionParams = yup.object({ sessionId: uuidString().required() });

/** /me — the signed-in user's account and devices. Mounted behind `authenticate`. */
export function accountRoutes(service: AuthService, mfa: MfaService): Router {
  const me: RequestHandler = async (req, res) => {
    res.json({ data: await service.getMe(getAuth(req).userId) });
  };

  // The user id comes from the session only; unknown body fields (email, id…) are stripped.
  const updateProfile: RequestHandler = async (req, res) => {
    const input = validated(req, 'body', updateProfileSchema);
    res.json({ data: await service.updateProfile(getAuth(req).userId, input) });
  };

  const sessions: RequestHandler = async (req, res) => {
    const { userId, sessionId } = getAuth(req);
    res.json({ data: await service.listSessions(userId, sessionId) });
  };

  const revokeSession: RequestHandler = async (req, res) => {
    const { sessionId } = validated(req, 'params', sessionParams);
    await service.revokeSession(getAuth(req).userId, sessionId, requestMeta(req));
    res.status(204).end();
  };

  const revokeOthers: RequestHandler = async (req, res) => {
    const { userId, sessionId } = getAuth(req);
    const revoked = await service.revokeOtherSessions(userId, sessionId);
    res.json({ data: { revoked } });
  };

  const changePassword: RequestHandler = async (req, res) => {
    const { userId, sessionId } = getAuth(req);
    await service.changePassword(
      userId,
      sessionId,
      validated(req, 'body', changePasswordSchema),
      requestMeta(req),
    );
    res.status(204).end();
  };

  const mfaStatus: RequestHandler = async (req, res) => {
    res.json({ data: await mfa.status(getAuth(req).userId) });
  };
  const mfaSetup: RequestHandler = async (req, res) => {
    res.set('Cache-Control', 'no-store').json({ data: await mfa.beginSetup(getAuth(req).userId) });
  };
  const mfaConfirm: RequestHandler = async (req, res) => {
    const { code } = validated(req, 'body', mfaConfirmSchema);
    const codes = await mfa.confirmSetup(getAuth(req).userId, code, requestMeta(req));
    res.set('Cache-Control', 'no-store').json({ data: codes });
  };
  const mfaDisable: RequestHandler = async (req, res) => {
    const { password, code } = validated(req, 'body', mfaSensitiveActionSchema);
    await mfa.disable(getAuth(req).userId, password, code, requestMeta(req));
    res.status(204).end();
  };
  const mfaRecoveryCodes: RequestHandler = async (req, res) => {
    const { password, code } = validated(req, 'body', mfaSensitiveActionSchema);
    const codes = await mfa.regenerateRecoveryCodes(
      getAuth(req).userId,
      password,
      code,
      requestMeta(req),
    );
    res.set('Cache-Control', 'no-store').json({ data: codes });
  };

  const router = Router();
  router.get('/', me);
  router.patch('/', validate({ body: updateProfileSchema }), updateProfile);
  router.get('/mfa', mfaStatus);
  router.post('/mfa/setup', mfaSetup);
  router.post('/mfa/confirm', validate({ body: mfaConfirmSchema }), mfaConfirm);
  router.post('/mfa/disable', validate({ body: mfaSensitiveActionSchema }), mfaDisable);
  router.post(
    '/mfa/recovery-codes',
    validate({ body: mfaSensitiveActionSchema }),
    mfaRecoveryCodes,
  );
  router.get('/sessions', sessions);
  router.delete('/sessions/:sessionId', validate({ params: sessionParams }), revokeSession);
  router.post('/sessions/revoke-others', revokeOthers);
  router.post('/password', validate({ body: changePasswordSchema }), changePassword);
  return router;
}
