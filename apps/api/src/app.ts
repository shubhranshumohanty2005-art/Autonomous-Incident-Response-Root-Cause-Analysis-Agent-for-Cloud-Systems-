import express, { type Express, type Request } from 'express';
import cookieParser from 'cookie-parser';
import swaggerUi from 'swagger-ui-express';
import type { Logger } from 'pino';
import type { AppEnv } from './config/env.js';
import { loadOpenApiDocument } from './lib/openapi.js';
import type { RedisLike } from './lib/redis.js';
import { createRequireAuth } from './middleware/auth.js';
import { correlationIdMiddleware } from './middleware/correlation.js';
import { createCsrfMiddleware } from './middleware/csrf.js';
import { createErrorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { createHttpLogger } from './middleware/httpLogger.js';
import { createRateLimiter, getClientIp } from './middleware/rateLimit.js';
import {
  createCorsMiddleware,
  createHelmetMiddleware,
  sanitizeNoSqlMiddleware,
} from './middleware/security.js';
import { HttpExecutorClient, type ExecutorClient } from './modules/actions/executorClient.js';
import { createActionsRouter } from './modules/actions/routes.js';
import { ActionsService } from './modules/actions/service.js';
import { AiServiceBridge } from './modules/ai/bridge.js';
import { createApiKeysRouter } from './modules/apikeys/routes.js';
import { createAuditRouter } from './modules/audit/routes.js';
import type { FirebaseTokenVerifier } from './modules/auth/firebase.js';
import type { OtpMailer } from './modules/auth/mailer.js';
import { createAuthRouter } from './modules/auth/routes.js';
import { AuthService } from './modules/auth/service.js';
import { createChatRouter } from './modules/chat/routes.js';
import { createEvalRouter } from './modules/eval/routes.js';
import { createFeedbackRouter } from './modules/feedback/routes.js';
import { createHealthRouter } from './modules/health/routes.js';
import { createIncidentsRouter } from './modules/incidents/routes.js';
import { createIngestRouter } from './modules/ingest/routes.js';
import { createKnowledgeRouter } from './modules/knowledge/routes.js';
import { createModelsRouter } from './modules/models/routes.js';
import {
  createNotificationMailer,
  NotificationService,
  type NotificationMailer,
} from './modules/notifications/service.js';
import { createOrganizationsRouter } from './modules/organizations/routes.js';
import { createOverviewRouter } from './modules/overview/routes.js';
import { createPostmortemsRouter } from './modules/postmortems/routes.js';
import { createServicesRouter } from './modules/services/routes.js';
import { createTopologyRouter } from './modules/topology/routes.js';
import { createUsersRouter } from './modules/users/routes.js';
import type { QueueManager } from './queues/index.js';
import type { SocketEmitter } from './sockets/emitter.js';

export interface AppDependencies {
  env: AppEnv;
  logger: Logger;
  redis: RedisLike;
  queues: QueueManager;
  firebaseVerifier: FirebaseTokenVerifier;
  otpMailer: OtpMailer;
  notificationMailer?: NotificationMailer;
  notificationService?: NotificationService;
  socketEmitter?: SocketEmitter;
  executorClient?: ExecutorClient;
  aiBridge?: AiServiceBridge;
}

export function createApp(deps: AppDependencies): Express {
  const {
    env,
    logger,
    redis,
    queues,
    firebaseVerifier,
    otpMailer,
    notificationMailer,
    notificationService,
    socketEmitter,
    executorClient,
    aiBridge,
  } = deps;
  const app = express();

  app.disable('x-powered-by');
  if (env.TRUST_PROXY) {
    app.set('trust proxy', 1);
  }

  // Core cross-cutting middleware
  app.use(correlationIdMiddleware);
  app.use(createHttpLogger(logger));
  app.use(createCorsMiddleware(env));
  app.use(cookieParser());

  // Parse JSON while retaining raw bytes for HMAC webhook signature verification
  app.use(
    express.json({
      limit: '1mb',
      verify: (req, _res, buf) => {
        (req as Request).rawBody = Buffer.from(buf);
      },
    }),
  );
  app.use(express.urlencoded({ extended: false, limit: '256kb' }));
  app.use(sanitizeNoSqlMiddleware);

  // Health probes (no auth, no CSP restriction overhead)
  app.use('/health', createHealthRouter(redis));

  // OpenAPI / Swagger UI at /api/v1/docs (uses inline Swagger assets, mounted before strict API CSP)
  const openApiDoc = loadOpenApiDocument();
  app.use(
    '/api/v1/docs',
    swaggerUi.serve,
    swaggerUi.setup(openApiDoc, {
      customSiteTitle: 'OpsPilot API Docs',
    }),
  );

  // Strict Helmet headers for all API endpoints
  app.use(createHelmetMiddleware());

  // Per-IP global rate limit for API surface
  const ipRateLimiter = createRateLimiter({
    redis,
    prefix: 'ip',
    windowSeconds: env.RATE_LIMIT_WINDOW_SECONDS,
    max: env.RATE_LIMIT_MAX_IP,
    keyFn: getClientIp,
  });

  const api = express.Router();
  api.use(ipRateLimiter);

  // Auth routes (Firebase ID token + Email OTP + TOTP + recovery codes + refresh rotation)
  const authService = new AuthService(env, redis, firebaseVerifier, otpMailer, logger);
  api.use('/auth', createAuthRouter(env, redis, authService));

  const resolvedNotificationMailer = notificationMailer ?? createNotificationMailer(env, logger);
  const resolvedNotificationService =
    notificationService ?? new NotificationService(env, redis, resolvedNotificationMailer, logger);

  // Machine ingestion routes (API key or HMAC-SHA256 webhook signature — no browser CSRF/session)
  api.use(
    '/ingest',
    createIngestRouter(env, redis, queues, logger, socketEmitter, resolvedNotificationService),
  );

  // Authenticated browser API routes (session cookie + per-user rate limit + CSRF check)
  const requireAuth = createRequireAuth(env, redis);
  const userRateLimiter = createRateLimiter({
    redis,
    prefix: 'user',
    windowSeconds: env.RATE_LIMIT_WINDOW_SECONDS,
    max: env.RATE_LIMIT_MAX_USER,
    keyFn: (req) => req.auth?.userId ?? null,
  });
  const requireCsrf = createCsrfMiddleware(env);
  const resolvedExecutorClient =
    executorClient ?? (env.EXECUTOR_SERVICE_TOKEN ? new HttpExecutorClient(env, logger) : undefined);
  const resolvedAiBridge =
    aiBridge ??
    new AiServiceBridge(env, socketEmitter, logger, resolvedNotificationService);
  const actionsService = new ActionsService(
    env,
    redis,
    queues,
    socketEmitter,
    logger,
    resolvedExecutorClient,
    resolvedNotificationService,
  );

  const authed = express.Router();
  authed.use(requireAuth);
  authed.use(userRateLimiter);
  authed.use(requireCsrf);

  authed.use('/orgs', createOrganizationsRouter(env, logger));
  authed.use('/overview', createOverviewRouter(actionsService));
  authed.use('/services', createServicesRouter());
  authed.use('/topology', createTopologyRouter());
  authed.use('/incidents', createIncidentsRouter(queues, socketEmitter, logger));
  authed.use('/incidents', createFeedbackRouter(resolvedAiBridge, logger));
  authed.use('/actions', createActionsRouter(actionsService));
  authed.use('/chat', createChatRouter(socketEmitter, resolvedAiBridge));
  authed.use('/postmortems', createPostmortemsRouter(logger));
  authed.use('/knowledge', createKnowledgeRouter(env, logger, resolvedAiBridge));
  authed.use('/models', createModelsRouter(resolvedAiBridge, resolvedNotificationService, logger));
  authed.use('/eval', createEvalRouter(env, logger));
  authed.use('/users', createUsersRouter(logger));
  authed.use('/api-keys', createApiKeysRouter(env, logger));
  authed.use('/audit', createAuditRouter());

  api.use(authed);
  app.use('/api/v1', api);

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));

  return app;
}
