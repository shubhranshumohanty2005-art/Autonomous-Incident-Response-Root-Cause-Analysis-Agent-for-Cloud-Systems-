import { randomUUID } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Role } from '@opspilot/shared';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import pino from 'pino';
import { createApp } from '../../src/app.js';
import { loadEnv, type AppEnv } from '../../src/config/env.js';
import { generateOpaqueToken, hashWithPepper } from '../../src/lib/crypto.js';
import { connectMongo, disconnectMongo } from '../../src/lib/mongo.js';
import type { StoredSession } from '../../src/middleware/auth.js';
import type { FirebaseTokenVerifier, VerifiedFirebaseIdentity } from '../../src/modules/auth/firebase.js';
import type { OtpEmailMessage, OtpMailer } from '../../src/modules/auth/mailer.js';
import type {
  NotificationEmailMessage,
  NotificationMailer,
} from '../../src/modules/notifications/service.js';
import { UserModel } from '../../src/modules/users/model.js';
import type { QueueManager } from '../../src/queues/index.js';
import type {
  AlertJobPayload,
  DeadLetterJobPayload,
  EnqueuedJob,
  InvestigationJobPayload,
  RemediationJobPayload,
} from '../../src/queues/types.js';
import type { SocketEmitter } from '../../src/sockets/emitter.js';
import { InMemoryRedis } from './inMemoryRedis.js';

export class InMemoryQueueManager implements QueueManager {
  public readonly alerts: Array<{ id: string; payload: AlertJobPayload }> = [];
  public readonly investigations: Array<{ id: string; payload: InvestigationJobPayload }> = [];
  public readonly remediations: Array<{ id: string; payload: RemediationJobPayload }> = [];
  public readonly dlq: Array<{ id: string; entry: DeadLetterJobPayload }> = [];

  public async enqueueAlert(payload: AlertJobPayload, jobId?: string): Promise<EnqueuedJob> {
    const id = jobId ?? `alert-${randomUUID()}`;
    this.alerts.push({ id, payload });
    return { id, queue: 'alerts', name: payload.kind };
  }

  public async enqueueInvestigation(payload: InvestigationJobPayload): Promise<EnqueuedJob> {
    const id = `inv-${randomUUID()}`;
    this.investigations.push({ id, payload });
    return { id, queue: 'investigations', name: 'investigate' };
  }

  public async enqueueRemediation(payload: RemediationJobPayload): Promise<EnqueuedJob> {
    const id = `rem-${payload.actionId}`;
    this.remediations.push({ id, payload });
    return { id, queue: 'remediations', name: payload.type };
  }

  public async routeToDlq(entry: DeadLetterJobPayload): Promise<EnqueuedJob> {
    const id = `dlq-${randomUUID()}`;
    this.dlq.push({ id, entry });
    return { id, queue: 'dlq', name: `${entry.sourceQueue}.dead_letter` };
  }

  public async close(): Promise<void> {}
}

export class FakeFirebaseVerifier implements FirebaseTokenVerifier {
  public readonly tokens = new Map<string, VerifiedFirebaseIdentity>();

  public async verifyIdToken(idToken: string): Promise<VerifiedFirebaseIdentity> {
    const found = this.tokens.get(idToken);
    if (!found) {
      throw new Error('Invalid Firebase ID token');
    }
    return found;
  }
}

export class CaptureOtpMailer implements OtpMailer {
  public readonly sent: OtpEmailMessage[] = [];

  public async sendOtp(message: OtpEmailMessage): Promise<void> {
    this.sent.push(message);
  }
}

export class CaptureNotificationMailer implements NotificationMailer {
  public readonly sent: NotificationEmailMessage[] = [];

  public async sendNotification(message: NotificationEmailMessage): Promise<void> {
    this.sent.push(message);
  }
}

export function buildTestEnv(overrides: Record<string, string> = {}): AppEnv {
  return loadEnv({
    NODE_ENV: 'test',
    LOG_LEVEL: 'fatal',
    API_PORT: '4001',
    CORS_ORIGINS: 'http://localhost:5174,http://localhost:5173',
    AI_SERVICE_URL: 'http://127.0.0.1:59999',
    INTERNAL_SERVICE_TOKEN: 'test-internal-service-token-1234567890',
    WEBHOOK_HMAC_SECRET: 'test-webhook-hmac-secret-1234567890',
    OTP_HMAC_SECRET: 'test-otp-hmac-secret-1234567890',
    SESSION_HMAC_SECRET: 'test-session-hmac-secret-1234567890',
    MONGO_URI: 'mongodb://127.0.0.1:27018/opspilot_test',
    REDIS_URL: 'redis://127.0.0.1:6380',
    ADMIN_EMAILS: 'admin@opspilot.test',
    COOKIE_SECURE: 'true',
    OTP_EMAIL_TRANSPORT: 'console',
    RATE_LIMIT_MAX_IP: '1000',
    RATE_LIMIT_MAX_USER: '1000',
    RATE_LIMIT_AUTH_MAX_IP: '200',
    ...overrides,
  });
}

export interface TestContext {
  mongoServer: MongoMemoryServer | null;
  env: AppEnv;
  redis: InMemoryRedis;
  queues: InMemoryQueueManager;
  firebase: FakeFirebaseVerifier;
  mailer: CaptureOtpMailer;
  notificationMailer: CaptureNotificationMailer;
  app: ReturnType<typeof createApp>;
  createAuthSession: (
    role: Role,
    email?: string,
    orgId?: string,
  ) => Promise<{
    userId: string;
    orgId: string;
    email: string;
    role: Role;
    cookie: string;
    csrfToken: string;
    sessionToken: string;
  }>;
  resetDb: () => Promise<void>;
  close: () => Promise<void>;
}

function detectCachedMongoVersion(): string | undefined {
  if (process.env['MONGOMS_VERSION']) return process.env['MONGOMS_VERSION'];
  try {
    const cacheDir = join(homedir(), '.cache', 'mongodb-binaries');
    const files = readdirSync(cacheDir);
    const match = files
      .map((f) => f.match(/^mongod-[a-z0-9_-]+-([0-9]+\.[0-9]+\.[0-9]+)(?:\.exe)?$/i))
      .find((m) => m !== null && m !== undefined);
    return match?.[1];
  } catch {
    return undefined;
  }
}

export async function createTestContext(
  options: { envOverrides?: Record<string, string>; socketEmitter?: SocketEmitter } = {},
): Promise<TestContext> {
  const externalMongoUri = process.env['TEST_MONGO_URI'];
  let mongoServer: MongoMemoryServer | null = null;
  let uri: string;

  if (externalMongoUri) {
    const dbName = `opspilot_test_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const base = new URL(externalMongoUri);
    base.pathname = `/${dbName}`;
    uri = base.toString();
  } else {
    const cachedVersion = detectCachedMongoVersion();
    mongoServer = await MongoMemoryServer.create(
      cachedVersion ? { binary: { version: cachedVersion } } : undefined,
    );
    uri = mongoServer.getUri();
  }

  await connectMongo(uri);

  const env = buildTestEnv({ MONGO_URI: uri, ...options.envOverrides });
  const logger = pino({ level: 'silent' });
  const redis = new InMemoryRedis();
  const queues = new InMemoryQueueManager();
  const firebase = new FakeFirebaseVerifier();
  const mailer = new CaptureOtpMailer();
  const notificationMailer = new CaptureNotificationMailer();

  const app = createApp({
    env,
    logger,
    redis,
    queues,
    firebaseVerifier: firebase,
    otpMailer: mailer,
    notificationMailer,
    socketEmitter: options.socketEmitter,
  });

  const createAuthSession: TestContext['createAuthSession'] = async (
    role,
    email = `${role}-${randomUUID().slice(0, 6)}@opspilot.test`,
    orgId = 'org-default',
  ) => {
    const user = await UserModel.create({
      orgId,
      firebaseUid: `fb-${randomUUID()}`,
      email,
      name: `Test ${role}`,
      photo: null,
      role,
      lastLoginAt: new Date(),
    });
    const sessionToken = generateOpaqueToken(32);
    const sessionHash = hashWithPepper(env.SESSION_HMAC_SECRET, sessionToken);
    const csrfToken = generateOpaqueToken(24);
    const payload: StoredSession = {
      userId: user._id.toString(),
      orgId: user.orgId,
      firebaseUid: user.firebaseUid,
      email: user.email,
      name: user.name,
      role: user.role,
      csrfToken,
      trustedDevice: false,
      createdAt: new Date().toISOString(),
    };
    await redis.set(`session:${sessionHash}`, JSON.stringify(payload), { ex: 3600 });

    return {
      userId: user._id.toString(),
      orgId: user.orgId,
      email: user.email,
      role: user.role,
      cookie: `${env.COOKIE_NAME}=${sessionToken}; ${env.CSRF_COOKIE_NAME}=${csrfToken}`,
      csrfToken,
      sessionToken,
    };
  };

  const resetDb = async () => {
    const collections = mongoose.connection.collections;
    for (const name of Object.keys(collections)) {
      if (name === 'auditlogs') {
        await collections[name]?.collection.deleteMany({});
      } else {
        await collections[name]?.deleteMany({});
      }
    }
    queues.alerts.length = 0;
    queues.investigations.length = 0;
    queues.remediations.length = 0;
    queues.dlq.length = 0;
    mailer.sent.length = 0;
    notificationMailer.sent.length = 0;
    firebase.tokens.clear();
  };

  const close = async () => {
    if (externalMongoUri && mongoose.connection.readyState === 1) {
      await mongoose.connection.dropDatabase().catch(() => {});
    }
    await disconnectMongo();
    if (mongoServer) {
      await mongoServer.stop();
    }
  };

  return {
    mongoServer,
    env,
    redis,
    queues,
    firebase,
    mailer,
    notificationMailer,
    app,
    createAuthSession,
    resetDb,
    close,
  };
}
