import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import pino from 'pino';
import { io as ioClient, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SOCKET_EVENTS, type ClientToServerEvents, type ServerToClientEvents } from '@opspilot/shared';
import { attachSocketServer, type SocketEmitter } from '../src/sockets/index.js';
import { createTestContext, type TestContext } from './helpers/testContext.js';

type TestSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

function connectSocket(port: number, cookie?: string): Promise<TestSocket> {
  return new Promise((resolve, reject) => {
    const socket: TestSocket = ioClient(`http://127.0.0.1:${port}`, {
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
      extraHeaders: cookie ? { Cookie: cookie } : undefined,
    });
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', (err) => {
      socket.close();
      reject(err);
    });
  });
}

describe('Socket.IO authenticated real-time server and RBAC rooms', () => {
  let ctx: TestContext;
  let httpServer: HttpServer;
  let port: number;
  let emitter: SocketEmitter;
  let closeIo: () => Promise<void>;

  beforeAll(async () => {
    ctx = await createTestContext();
    httpServer = createServer();
    const attached = attachSocketServer(httpServer, ctx.env, ctx.redis, pino({ level: 'silent' }));
    emitter = attached.emitter;
    closeIo = () => new Promise<void>((resolve) => attached.io.close(() => resolve()));

    await new Promise<void>((resolve) => {
      httpServer.listen(0, '127.0.0.1', () => {
        port = (httpServer.address() as AddressInfo).port;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await closeIo();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    await ctx.close();
  });

  it('rejects unauthenticated handshakes', async () => {
    await expect(connectSocket(port)).rejects.toThrow(/UNAUTHORIZED/i);
    await expect(connectSocket(port, `${ctx.env.COOKIE_NAME}=invalid-token-1234567890`)).rejects.toThrow(
      /UNAUTHORIZED/i,
    );
  });

  it('enforces RBAC room isolation and delivers all 6 typed events', async () => {
    const viewerSession = await ctx.createAuthSession('viewer');
    const operatorSession = await ctx.createAuthSession('operator');

    const viewerSock = await connectSocket(port, viewerSession.cookie);
    const operatorSock = await connectSocket(port, operatorSession.cookie);

    const now = new Date().toISOString();
    const sampleIncident = {
      id: 'inc-sock-1',
      title: 'Socket test incident',
      severity: 'high' as const,
      status: 'open' as const,
      services: ['checkout'],
      startedAt: now,
      alertCount: 2,
      inconclusive: false,
      createdAt: now,
      updatedAt: now,
    };

    const sampleAction = {
      id: 'act-sock-1',
      incidentId: 'inc-sock-1',
      type: 'restart' as const,
      params: { service: 'checkout', reason: 'Hung workers' },
      risk: 'low' as const,
      status: 'pending' as const,
      requestedBy: 'ops@opspilot.test',
      expiresAt: now,
      rollbackPlan: 'No rollback needed',
      evidenceIds: [],
      createdAt: now,
      updatedAt: now,
    };

    // Viewer subscribes to inc-sock-1
    viewerSock.emit(SOCKET_EVENTS.CLIENT_SUBSCRIBE_INCIDENT, 'inc-sock-1');
    await new Promise((r) => setTimeout(r, 50));

    // 1. incident.created reaches both viewer & operator
    const createdPromise = new Promise<string>((resolve) =>
      viewerSock.once(SOCKET_EVENTS.INCIDENT_CREATED, (p) => resolve(p.incident.id)),
    );
    emitter.emitIncidentCreated(sampleIncident, 'org-default');
    expect(await createdPromise).toBe('inc-sock-1');

    // 2. incident.updated
    const updatedPromise = new Promise<string>((resolve) =>
      operatorSock.once(SOCKET_EVENTS.INCIDENT_UPDATED, (p) => resolve(p.incident.status)),
    );
    emitter.emitIncidentUpdated({ ...sampleIncident, status: 'investigating' }, 'open', 'org-default');
    expect(await updatedPromise).toBe('investigating');

    // 3. agent.step reaches subscribed viewer
    const stepPromise = new Promise<string>((resolve) =>
      viewerSock.once(SOCKET_EVENTS.AGENT_STEP, (p) => resolve(p.step.agent)),
    );
    emitter.emitAgentStep(
      {
        id: 'step-1',
        incidentId: 'inc-sock-1',
        agent: 'logs',
        provider: 'recorded',
        model: 'test-model',
        outputSummary: 'Found timeout spike',
        tokens: 120,
        latencyMs: 250,
        status: 'succeeded',
        stepIndex: 0,
        startedAt: now,
      },
      'org-default',
    );
    expect(await stepPromise).toBe('logs');

    // 4. chat.token scoped to target user
    const chatPromise = new Promise<string>((resolve) =>
      viewerSock.once(SOCKET_EVENTS.CHAT_TOKEN, (p) => resolve(p.delta)),
    );
    emitter.emitChatToken({
      orgId: 'org-default',
      sessionId: 'chat-1',
      messageId: 'msg-1',
      delta: 'hello',
      done: true,
      userId: viewerSession.userId,
    });
    expect(await chatPromise).toBe('hello');

    // Unsubscribe viewer from inc-sock-1; action.pending must ONLY go to operator/admin room
    viewerSock.emit(SOCKET_EVENTS.CLIENT_UNSUBSCRIBE_INCIDENT, 'inc-sock-1');
    await new Promise((r) => setTimeout(r, 50));

    let viewerGotAction = false;
    viewerSock.once(SOCKET_EVENTS.ACTION_PENDING, () => {
      viewerGotAction = true;
    });

    // 5. action.pending
    const actionPendingPromise = new Promise<string>((resolve) =>
      operatorSock.once(SOCKET_EVENTS.ACTION_PENDING, (p) => resolve(p.action.id)),
    );
    emitter.emitActionPending(sampleAction, 'org-default');
    expect(await actionPendingPromise).toBe('act-sock-1');
    await new Promise((r) => setTimeout(r, 80));
    expect(viewerGotAction).toBe(false);

    // 6. action.updated
    const actionUpdatedPromise = new Promise<string>((resolve) =>
      operatorSock.once(SOCKET_EVENTS.ACTION_UPDATED, (p) => resolve(p.action.status)),
    );
    emitter.emitActionUpdated({ ...sampleAction, status: 'approved' }, 'pending', 'org-default');
    expect(await actionUpdatedPromise).toBe('approved');

    viewerSock.close();
    operatorSock.close();
  });
});
