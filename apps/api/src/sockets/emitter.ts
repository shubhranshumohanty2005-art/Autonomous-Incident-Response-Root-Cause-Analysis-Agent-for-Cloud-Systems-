import {
  ActionPendingEventSchema,
  ActionUpdatedEventSchema,
  AgentStepEventSchema,
  ChatTokenEventSchema,
  IncidentCreatedEventSchema,
  IncidentUpdatedEventSchema,
  SOCKET_EVENTS,
  type Action,
  type AgentStep,
  type ClientToServerEvents,
  type Incident,
  type KnowledgeCitation,
  type ServerToClientEvents,
} from '@opspilot/shared';
import type { Server as SocketServer } from 'socket.io';

export type TypedSocketServer = SocketServer<ClientToServerEvents, ServerToClientEvents>;

export interface SocketEmitter {
  emitIncidentCreated(incident: Incident): void;
  emitIncidentUpdated(incident: Incident, previousStatus?: Incident['status']): void;
  emitAgentStep(step: AgentStep): void;
  emitChatToken(params: {
    sessionId: string;
    messageId: string;
    delta: string;
    done: boolean;
    citations?: KnowledgeCitation[];
    evidenceIds?: string[];
    userId?: string;
  }): void;
  emitActionPending(action: Action): void;
  emitActionUpdated(action: Action, previousStatus?: Action['status']): void;
}

export function createSocketEmitter(io: TypedSocketServer): SocketEmitter {
  const now = () => new Date().toISOString();

  return {
    emitIncidentCreated(incident) {
      const payload = IncidentCreatedEventSchema.parse({ incident, timestamp: now() });
      io.to('role:viewer').to('role:operator').to('role:admin').emit(
        SOCKET_EVENTS.INCIDENT_CREATED,
        payload,
      );
    },
    emitIncidentUpdated(incident, previousStatus) {
      const payload = IncidentUpdatedEventSchema.parse({
        incident,
        previousStatus,
        timestamp: now(),
      });
      io.to(`incident:${incident.id}`)
        .to('role:viewer')
        .to('role:operator')
        .to('role:admin')
        .emit(SOCKET_EVENTS.INCIDENT_UPDATED, payload);
    },
    emitAgentStep(step) {
      const payload = AgentStepEventSchema.parse({ step, timestamp: now() });
      io.to(`incident:${step.incidentId}`).emit(SOCKET_EVENTS.AGENT_STEP, payload);
    },
    emitChatToken({ sessionId, messageId, delta, done, citations, evidenceIds, userId }) {
      const payload = ChatTokenEventSchema.parse({
        sessionId,
        messageId,
        delta,
        done,
        citations,
        evidenceIds,
        timestamp: now(),
      });
      const target = userId ? io.to(`user:${userId}`) : io.to('role:viewer').to('role:operator').to('role:admin');
      target.emit(SOCKET_EVENTS.CHAT_TOKEN, payload);
    },
    emitActionPending(action) {
      const payload = ActionPendingEventSchema.parse({ action, timestamp: now() });
      // Approvals are relevant to operators and admins (high-risk details remain server-enforced)
      io.to('role:operator').to('role:admin').to(`incident:${action.incidentId}`).emit(
        SOCKET_EVENTS.ACTION_PENDING,
        payload,
      );
    },
    emitActionUpdated(action, previousStatus) {
      const payload = ActionUpdatedEventSchema.parse({
        action,
        previousStatus,
        timestamp: now(),
      });
      io.to('role:operator')
        .to('role:admin')
        .to(`incident:${action.incidentId}`)
        .emit(SOCKET_EVENTS.ACTION_UPDATED, payload);
    },
  };
}
