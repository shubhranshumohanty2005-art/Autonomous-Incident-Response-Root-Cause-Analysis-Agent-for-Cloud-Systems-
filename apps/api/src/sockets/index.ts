import type { Server as HttpServer } from 'node:http';
import { Server as SocketServer } from 'socket.io';
import type { Logger } from 'pino';
import {
  EntityIdSchema,
  SOCKET_EVENTS,
  type ClientToServerEvents,
  type Role,
  type ServerToClientEvents,
} from '@opspilot/shared';
import type { AppEnv } from '../config/env.js';
import type { RedisLike } from '../lib/redis.js';
import { loadSessionFromToken, parseCookieHeader } from '../middleware/auth.js';
import { createSocketEmitter, type SocketEmitter, type TypedSocketServer } from './emitter.js';

export interface SocketData {
  userId: string;
  email: string;
  role: Role;
  sessionHash: string;
}

export interface AttachedSockets {
  io: TypedSocketServer;
  emitter: SocketEmitter;
}

const ROLE_ROOMS: Record<Role, string[]> = {
  viewer: ['role:viewer'],
  operator: ['role:viewer', 'role:operator', 'role:responder'],
  responder: ['role:viewer', 'role:operator', 'role:responder'],
  approver: ['role:viewer', 'role:operator', 'role:responder', 'role:approver'],
  admin: ['role:viewer', 'role:operator', 'role:responder', 'role:approver', 'role:admin'],
};

export function attachSocketServer(
  httpServer: HttpServer,
  env: Pick<AppEnv, 'CORS_ORIGINS' | 'COOKIE_NAME' | 'SESSION_HMAC_SECRET'>,
  redis: RedisLike,
  logger: Logger,
): AttachedSockets {
  const io = new SocketServer<
    ClientToServerEvents,
    ServerToClientEvents,
    Record<string, never>,
    SocketData
  >(httpServer, {
    cors: {
      origin: env.CORS_ORIGINS,
      credentials: true,
    },
  });

  // Authenticate every Socket.IO handshake via the httpOnly session cookie stored in Redis
  io.use(async (socket, next) => {
    try {
      const cookies = parseCookieHeader(socket.handshake.headers.cookie);
      const token = cookies[env.COOKIE_NAME];
      const auth = await loadSessionFromToken(token, env, redis);
      if (!auth) {
        next(new Error('UNAUTHORIZED'));
        return;
      }
      socket.data.userId = auth.userId;
      socket.data.email = auth.email;
      socket.data.role = auth.role;
      socket.data.sessionHash = auth.sessionHash;
      next();
    } catch (err) {
      logger.warn({ err }, 'Socket.IO auth handshake failed');
      next(new Error('UNAUTHORIZED'));
    }
  });

  io.on('connection', (socket) => {
    const { userId, role } = socket.data;
    for (const room of ROLE_ROOMS[role]) {
      void socket.join(room);
    }
    void socket.join(`user:${userId}`);

    socket.on(SOCKET_EVENTS.CLIENT_SUBSCRIBE_INCIDENT, (incidentId) => {
      const parsed = EntityIdSchema.safeParse(incidentId);
      if (!parsed.success) return;
      void socket.join(`incident:${parsed.data}`);
    });

    socket.on(SOCKET_EVENTS.CLIENT_UNSUBSCRIBE_INCIDENT, (incidentId) => {
      const parsed = EntityIdSchema.safeParse(incidentId);
      if (!parsed.success) return;
      void socket.leave(`incident:${parsed.data}`);
    });

    socket.on('disconnect', (reason) => {
      logger.debug({ userId, role, reason }, 'Socket disconnected');
    });
  });

  return {
    io,
    emitter: createSocketEmitter(io),
  };
}

export * from './emitter.js';
