import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  CreateSessionRequestSchema,
  CreateSessionResponseSchema,
  CurrentUserResponseSchema,
  ResendOtpRequestSchema,
  ResendOtpResponseSchema,
  VerifyOtpRequestSchema,
  VerifyOtpResponseSchema,
} from '@opspilot/shared';
import type { AppEnv } from '../../config/env.js';
import type { RedisLike } from '../../lib/redis.js';
import { createRequireAuth } from '../../middleware/auth.js';
import { createCsrfMiddleware } from '../../middleware/csrf.js';
import { createRateLimiter, getClientIp } from '../../middleware/rateLimit.js';
import { validateRequest } from '../../middleware/validate.js';
import { toUserDto, UserModel } from '../users/model.js';
import type { AuthService } from './service.js';

const LogoutBodySchema = z
  .object({
    revokeTrustedDevice: z.boolean().optional().default(true),
  })
  .optional();

export function createAuthRouter(
  env: AppEnv,
  redis: RedisLike,
  authService: AuthService,
): Router {
  const router = Router();
  const requireAuth = createRequireAuth(env, redis);
  const requireCsrf = createCsrfMiddleware(env);
  const authRateLimit = createRateLimiter({
    redis,
    prefix: 'auth-ip',
    windowSeconds: env.RATE_LIMIT_WINDOW_SECONDS,
    max: env.RATE_LIMIT_AUTH_MAX_IP,
    keyFn: getClientIp,
  });

  const setSessionCookies = (
    res: Response,
    sessionToken: string,
    csrfToken: string,
    trustedDeviceToken?: string,
  ) => {
    const sessionMaxAgeMs = env.SESSION_TTL_HOURS * 3600 * 1000;
    res.cookie(env.COOKIE_NAME, sessionToken, {
      httpOnly: true,
      sameSite: 'strict',
      secure: env.COOKIE_SECURE,
      maxAge: sessionMaxAgeMs,
      path: '/',
    });
    res.cookie(env.CSRF_COOKIE_NAME, csrfToken, {
      httpOnly: false,
      sameSite: 'strict',
      secure: env.COOKIE_SECURE,
      maxAge: sessionMaxAgeMs,
      path: '/',
    });
    if (trustedDeviceToken) {
      res.cookie(env.TRUSTED_DEVICE_COOKIE_NAME, trustedDeviceToken, {
        httpOnly: true,
        sameSite: 'strict',
        secure: env.COOKIE_SECURE,
        maxAge: env.TRUSTED_DEVICE_TTL_DAYS * 86400 * 1000,
        path: '/',
      });
    }
  };

  router.post(
    '/session',
    authRateLimit,
    validateRequest({ body: CreateSessionRequestSchema }),
    async (req: Request, res: Response) => {
      const { idToken } = req.validatedBody as z.infer<typeof CreateSessionRequestSchema>;
      const trustedCookie =
        typeof req.cookies?.[env.TRUSTED_DEVICE_COOKIE_NAME] === 'string'
          ? (req.cookies[env.TRUSTED_DEVICE_COOKIE_NAME] as string)
          : undefined;

      const result = await authService.createSession(idToken, trustedCookie, {
        ip: getClientIp(req),
        requestId: req.requestId,
      });

      if (result.status === 'authenticated' && result.sessionToken && result.csrfToken && result.user) {
        setSessionCookies(res, result.sessionToken, result.csrfToken);
        const payload = CreateSessionResponseSchema.parse({
          status: 'authenticated',
          emailMasked: result.emailMasked,
          resendAfterSeconds: 0,
          user: result.user,
          csrfToken: result.csrfToken,
        });
        res.status(200).json(payload);
        return;
      }

      const payload = CreateSessionResponseSchema.parse({
        status: 'otp_required',
        challengeId: result.challengeId,
        emailMasked: result.emailMasked,
        resendAfterSeconds: result.resendAfterSeconds,
      });
      res.status(200).json(payload);
    },
  );

  router.post(
    '/otp/verify',
    authRateLimit,
    validateRequest({ body: VerifyOtpRequestSchema }),
    async (req: Request, res: Response) => {
      const { challengeId, code, trustDevice } = req.validatedBody as z.infer<
        typeof VerifyOtpRequestSchema
      >;
      const result = await authService.verifyOtp(challengeId, code, trustDevice, {
        ip: getClientIp(req),
        requestId: req.requestId,
      });

      setSessionCookies(res, result.sessionToken, result.csrfToken, result.trustedDeviceToken);
      const payload = VerifyOtpResponseSchema.parse({
        status: 'authenticated',
        user: result.user,
        csrfToken: result.csrfToken,
        trustedDeviceExpiresAt: result.trustedDeviceExpiresAt,
      });
      res.status(200).json(payload);
    },
  );

  router.post(
    '/otp/resend',
    authRateLimit,
    validateRequest({ body: ResendOtpRequestSchema }),
    async (req: Request, res: Response) => {
      const { challengeId } = req.validatedBody as z.infer<typeof ResendOtpRequestSchema>;
      const result = await authService.resendOtp(challengeId, {
        ip: getClientIp(req),
        requestId: req.requestId,
      });
      res.status(200).json(ResendOtpResponseSchema.parse(result));
    },
  );

  router.get('/me', requireAuth, async (req: Request, res: Response) => {
    const auth = req.auth!;
    const userDoc = await UserModel.findById(auth.userId);
    if (!userDoc) {
      res.status(401).json({
        error: {
          code: 'AUTH_REQUIRED',
          message: 'Session user no longer exists',
          requestId: req.requestId ?? 'unknown',
        },
      });
      return;
    }
    const payload = CurrentUserResponseSchema.parse({
      user: toUserDto(userDoc),
      csrfToken: auth.csrfToken,
      trustedDevice: auth.trustedDevice,
    });
    res.status(200).json(payload);
  });

  router.post(
    '/logout',
    requireAuth,
    requireCsrf,
    validateRequest({ body: LogoutBodySchema }),
    async (req: Request, res: Response) => {
      const auth = req.auth!;
      const body = req.validatedBody as { revokeTrustedDevice?: boolean } | undefined;
      const revokeTrustedDevice = body?.revokeTrustedDevice ?? true;
      const trustedCookie =
        typeof req.cookies?.[env.TRUSTED_DEVICE_COOKIE_NAME] === 'string'
          ? (req.cookies[env.TRUSTED_DEVICE_COOKIE_NAME] as string)
          : undefined;

      await authService.logout({
        sessionHash: auth.sessionHash,
        userId: auth.userId,
        role: auth.role,
        trustedDeviceCookie: trustedCookie,
        revokeTrustedDevice,
        ip: getClientIp(req),
        requestId: req.requestId,
      });

      res.clearCookie(env.COOKIE_NAME, { path: '/' });
      res.clearCookie(env.CSRF_COOKIE_NAME, { path: '/' });
      if (revokeTrustedDevice) {
        res.clearCookie(env.TRUSTED_DEVICE_COOKIE_NAME, { path: '/' });
      }
      res.status(200).json({ ok: true });
    },
  );

  return router;
}
