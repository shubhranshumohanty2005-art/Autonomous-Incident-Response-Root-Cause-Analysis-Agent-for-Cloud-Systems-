import type { Server as HttpServer } from 'node:http';
import mongoose from 'mongoose';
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
import { IncidentModel } from '../modules/incidents/model.js';
import { createSocketEmitter, type SocketEmitter, type TypedSocketServer } from './emitter.js';

export interface SocketData {
  userId: string;
  orgId: string;
  email: string;
  role: Role;
  sessionHash: string;
}

export interface AttachedSockets {
  io: TypedSocketServer;
  emitter: SocketEmitter;
}

function orgRoleRooms(orgId: string, role: Role): string[] {
  const base: Record<Role, string[]> = {
    viewer: ['viewer'],
    operator: ['viewer', 'operator', 'responder'],
    responder: ['viewer', 'operator', 'responder'],
    approver: ['viewer', 'operator', 'responder', 'approver'],
    admin: ['viewer', 'operator', 'responder', 'approver', 'admin'],
  };
  return [`org:${orgId}`, ...base[role].map((r) => `org:${orgId}:role:${r}`)];
}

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
      socket.data.orgId = auth.orgId;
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
    const { userId, orgId, role } = socket.data;
    for (const room of orgRoleRooms(orgId, role)) {
      void socket.join(room);
    }
    void socket.join(`org:${orgId}:user:${userId}`);

    socket.on(SOCKET_EVENTS.CLIENT_SUBSCRIBE_INCIDENT, async (incidentId) => {
      const parsed = EntityIdSchema.safeParse(incidentId);
      if (!parsed.success) return;
      const targetId = parsed.data;

      // Enforce strict cross-org isolation on real incident documents
      if (mongoose.isValidObjectId(targetId)) {
        try {
          const existsInOrg = await IncidentModel.exists({ _id: targetId, orgId });
          if (!existsInOrg) {
            logger.warn({ userId, orgId, targetId }, 'Blocked cross-org or missing incident socket subscribe');
            return;
          }
        } catch {
          return;
        }
      }
      void socket.join(`org:${orgId}:incident:${targetId}`);
    });

    socket.on(SOCKET_EVENTS.CLIENT_UNSUBSCRIBE_INCIDENT, (incidentId) => {
      const parsed = EntityIdSchema.safeParse(incidentId);
      if (!parsed.success) return;
      void socket.leave(`org:${orgId}:incident:${parsed.data}`);
    });

    socket.on('disconnect', (reason) => {
      logger.debug({ userId, orgId, role, reason }, 'Socket disconnected');
    });
  });

  return {
    io,
    emitter: createSocketEmitter(io),
  };
}

export * from './emitter.js';
