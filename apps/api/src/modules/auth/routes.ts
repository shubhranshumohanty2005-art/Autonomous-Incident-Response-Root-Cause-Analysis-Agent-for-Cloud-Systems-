import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  CreateSessionRequestSchema,
  CreateSessionResponseSchema,
  CurrentUserResponseSchema,
  ResendOtpRequestSchema,
  ResendOtpResponseSchema,
  TotpSetupResponseSchema,
  TotpVerifyRequestSchema,
  VerifyLoginTotpRequestSchema,
  VerifyOtpRequestSchema,
  VerifyOtpResponseSchema,
} from '@opspilot/shared';
import type { AppEnv } from '../../config/env.js';
import { hashWithPepper } from '../../lib/crypto.js';
import type { RedisLike } from '../../lib/redis.js';
import { createRequireAuth } from '../../middleware/auth.js';
import { createCsrfMiddleware } from '../../middleware/csrf.js';
import { createRateLimiter, getClientIp } from '../../middleware/rateLimit.js';
import { validateRequest } from '../../middleware/validate.js';
import { recordAudit } from '../audit/service.js';
import { toUserDto, UserModel } from '../users/model.js';
import type { AuthService } from './service.js';

const LogoutBodySchema = z
  .object({
    revokeTrustedDevice: z.boolean().optional().default(true),
  })
  .optional();

const RefreshBodySchema = z
  .object({
    refreshToken: z.string().min(16).optional(),
  })
  .optional();

const TotpRecoveryRequestSchema = z.object({
  recoveryCode: z.string().min(8).max(64),
});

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
    refreshToken?: string,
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
    if (refreshToken) {
      res.cookie(env.REFRESH_COOKIE_NAME, refreshToken, {
        httpOnly: true,
        sameSite: 'strict',
        secure: env.COOKIE_SECURE,
        maxAge: env.REFRESH_TOKEN_TTL_DAYS * 86_400 * 1000,
        path: '/api/v1/auth',
      });
    }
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
        setSessionCookies(res, result.sessionToken, result.csrfToken, undefined, result.refreshToken);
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
        status: result.status === 'totp_required' ? 'totp_required' : 'otp_required',
        challengeId: result.challengeId,
        emailMasked: result.emailMasked,
        resendAfterSeconds: result.resendAfterSeconds,
      });
      res.status(200).json(payload);
    },
  );

  router.post(
    '/totp/login/verify',
    authRateLimit,
    validateRequest({ body: VerifyLoginTotpRequestSchema }),
    async (req: Request, res: Response) => {
      const { challengeId, code, recoveryCode } = req.validatedBody as z.infer<
        typeof VerifyLoginTotpRequestSchema
      >;
      const result = await authService.verifyLoginTotp({
        challengeId,
        code,
        recoveryCode,
        ip: getClientIp(req),
        requestId: req.requestId,
      });

      setSessionCookies(
        res,
        result.sessionToken,
        result.csrfToken,
        undefined,
        result.refreshToken,
      );
      const payload = VerifyOtpResponseSchema.parse({
        status: 'authenticated',
        user: result.user,
        csrfToken: result.csrfToken,
        trustedDeviceExpiresAt: null,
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

      setSessionCookies(
        res,
        result.sessionToken,
        result.csrfToken,
        result.trustedDeviceToken,
        result.refreshToken,
      );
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

  router.post(
    '/refresh',
    authRateLimit,
    validateRequest({ body: RefreshBodySchema }),
    async (req: Request, res: Response) => {
      const body = req.validatedBody as { refreshToken?: string } | undefined;
      const rawToken =
        typeof req.cookies?.[env.REFRESH_COOKIE_NAME] === 'string'
          ? (req.cookies[env.REFRESH_COOKIE_NAME] as string)
          : body?.refreshToken;

      const result = await authService.refreshSession(rawToken, {
        ip: getClientIp(req),
        requestId: req.requestId,
      });

      setSessionCookies(res, result.sessionToken, result.csrfToken, undefined, result.refreshToken);
      res.status(200).json({
        status: 'authenticated',
        user: result.user,
        csrfToken: result.csrfToken,
      });
    },
  );

  router.post('/totp/setup', requireAuth, requireCsrf, async (req: Request, res: Response) => {
    const auth = req.auth!;
    const result = await authService.setupTotp({
      userId: auth.userId,
      orgId: auth.orgId,
      ip: getClientIp(req),
      requestId: req.requestId,
    });
    res.status(200).json(TotpSetupResponseSchema.parse(result));
  });

  router.post('/totp/cancel', requireAuth, requireCsrf, async (req: Request, res: Response) => {
    const auth = req.auth!;
    const result = await authService.cancelTotpSetup({
      userId: auth.userId,
      orgId: auth.orgId,
      ip: getClientIp(req),
      requestId: req.requestId,
    });
    res.status(200).json(result);
  });

  router.post(
    '/totp/confirm',
    requireAuth,
    requireCsrf,
    validateRequest({ body: TotpVerifyRequestSchema }),
    async (req: Request, res: Response) => {
      const { code } = req.validatedBody as z.infer<typeof TotpVerifyRequestSchema>;
      const auth = req.auth!;
      const result = await authService.confirmTotp({
        userId: auth.userId,
        orgId: auth.orgId,
        code,
        ip: getClientIp(req),
        requestId: req.requestId,
      });
      res.status(200).json(result);
    },
  );

  router.post(
    '/totp/verify',
    requireAuth,
    requireCsrf,
    validateRequest({ body: TotpVerifyRequestSchema }),
    async (req: Request, res: Response) => {
      const { code } = req.validatedBody as z.infer<typeof TotpVerifyRequestSchema>;
      const auth = req.auth!;
      const result = await authService.verifyTotp({
        userId: auth.userId,
        orgId: auth.orgId,
        code,
        sessionHash: auth.sessionHash,
        ip: getClientIp(req),
        requestId: req.requestId,
      });
      res.status(200).json(result);
    },
  );

  router.post(
    '/totp/recovery',
    requireAuth,
    requireCsrf,
    validateRequest({ body: TotpRecoveryRequestSchema }),
    async (req: Request, res: Response) => {
      const { recoveryCode } = req.validatedBody as z.infer<typeof TotpRecoveryRequestSchema>;
      const auth = req.auth!;
      const result = await authService.verifyRecoveryCode({
        userId: auth.userId,
        orgId: auth.orgId,
        recoveryCode,
        sessionHash: auth.sessionHash,
        ip: getClientIp(req),
        requestId: req.requestId,
      });
      res.status(200).json(result);
    },
  );

  router.get('/trusted-devices', requireAuth, async (req: Request, res: Response) => {
    const auth = req.auth!;
    const ids = await redis.smembers(`user_devices:${auth.userId}`);
    const items: Array<{ id: string; createdAt: string; expiresAt: string; current: boolean }> = [];
    const currentCookie =
      typeof req.cookies?.[env.TRUSTED_DEVICE_COOKIE_NAME] === 'string'
        ? (req.cookies[env.TRUSTED_DEVICE_COOKIE_NAME] as string)
        : undefined;
    const currentHash = currentCookie
      ? hashWithPepper(env.SESSION_HMAC_SECRET, currentCookie)
      : null;

    for (const devHash of ids) {
      const raw = await redis.get(`td:${devHash}`);
      if (!raw) {
        await redis.srem(`user_devices:${auth.userId}`, devHash);
        continue;
      }
      try {
        const parsed = JSON.parse(raw) as {
          userId?: string;
          orgId?: string;
          createdAt?: string;
          expiresAt?: string;
        };
        if (parsed.userId !== auth.userId || (parsed.orgId && parsed.orgId !== auth.orgId)) continue;
        items.push({
          id: devHash,
          createdAt: parsed.createdAt ?? new Date().toISOString(),
          expiresAt: parsed.expiresAt ?? new Date().toISOString(),
          current: currentHash === devHash,
        });
      } catch {
        // Ignore malformed legacy entries
      }
    }
    res.status(200).json({ items });
  });

  router.delete(
    '/trusted-devices/:id',
    requireAuth,
    requireCsrf,
    async (req: Request, res: Response) => {
      const auth = req.auth!;
      const devId = String(req.params['id']);
      const isOwned = (await redis.smembers(`user_devices:${auth.userId}`)).includes(devId);
      let revoked = false;
      if (isOwned) {
        const rawTarget = await redis.get(`td:${devId}`);
        if (rawTarget) {
          try {
            const target = JSON.parse(rawTarget) as { userId?: string; orgId?: string };
            if (target.userId === auth.userId && (!target.orgId || target.orgId === auth.orgId)) {
              await redis.del(`td:${devId}`);
              await redis.srem(`user_devices:${auth.userId}`, devId);
              revoked = true;
            }
          } catch {
            await redis.del(`td:${devId}`);
            await redis.srem(`user_devices:${auth.userId}`, devId);
            revoked = true;
          }
        } else {
          await redis.srem(`user_devices:${auth.userId}`, devId);
        }
      }
      if (revoked) {
        await recordAudit({
          orgId: auth.orgId,
          actorId: auth.userId,
          actorRole: auth.role,
          eventType: 'auth.trusted_device.revoked',
          resourceType: 'trusted_device',
          resourceId: devId.slice(0, 16),
          outcome: 'succeeded',
          ip: getClientIp(req),
          requestId: req.requestId,
        });
      }
      const remaining = await redis.smembers(`user_devices:${auth.userId}`);
      const items: Array<{ id: string; createdAt: string; expiresAt: string; current: boolean }> = [];
      for (const devHash of remaining) {
        const raw = await redis.get(`td:${devHash}`);
        if (!raw) continue;
        try {
          const parsed = JSON.parse(raw) as {
            userId?: string;
            orgId?: string;
            createdAt?: string;
            expiresAt?: string;
          };
          if (parsed.userId !== auth.userId || (parsed.orgId && parsed.orgId !== auth.orgId)) continue;
          items.push({
            id: devHash,
            createdAt: parsed.createdAt ?? new Date().toISOString(),
            expiresAt: parsed.expiresAt ?? new Date().toISOString(),
            current: false,
          });
        } catch {
          // Ignore malformed legacy entries
        }
      }
      res.status(200).json({ items });
    },
  );

  router.get('/me', requireAuth, async (req: Request, res: Response) => {
    const auth = req.auth!;
    const userDoc = await UserModel.findOne({ _id: auth.userId, orgId: auth.orgId });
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
        orgId: auth.orgId,
        role: auth.role,
        refreshFamilyId: auth.refreshFamilyId,
        trustedDeviceCookie: trustedCookie,
        revokeTrustedDevice,
        ip: getClientIp(req),
        requestId: req.requestId,
      });

      res.clearCookie(env.COOKIE_NAME, { path: '/' });
      res.clearCookie(env.CSRF_COOKIE_NAME, { path: '/' });
      res.clearCookie(env.REFRESH_COOKIE_NAME, { path: '/api/v1/auth' });
      if (revokeTrustedDevice) {
        res.clearCookie(env.TRUSTED_DEVICE_COOKIE_NAME, { path: '/' });
      }
      res.status(200).json({ ok: true });
    },
  );

  return router;
}
