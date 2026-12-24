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
  emitIncidentCreated(incident: Incident, orgId: string): void;
  emitIncidentUpdated(incident: Incident, previousStatus: Incident['status'] | undefined, orgId: string): void;
  emitAgentStep(step: AgentStep, orgId: string): void;
  emitChatToken(params: {
    orgId: string;
    sessionId: string;
    messageId: string;
    delta: string;
    done: boolean;
    citations?: KnowledgeCitation[];
    evidenceIds?: string[];
    userId?: string;
  }): void;
  emitActionPending(action: Action, orgId?: string): void;
  emitActionUpdated(action: Action, previousStatus?: Action['status'], orgId?: string): void;
}

function assertOrgId(orgId: string | undefined): string {
  if (!orgId || !orgId.trim()) {
    throw new Error('SocketEmitter requires an explicit non-empty orgId for tenant room isolation');
  }
  return orgId;
}

export function createSocketEmitter(io: TypedSocketServer): SocketEmitter {
  const now = () => new Date().toISOString();

  return {
    emitIncidentCreated(incident, orgId) {
      const tenant = assertOrgId(orgId);
      const payload = IncidentCreatedEventSchema.parse({ incident, timestamp: now() });
      io.to(`org:${tenant}:role:viewer`)
        .to(`org:${tenant}:role:operator`)
        .to(`org:${tenant}:role:responder`)
        .to(`org:${tenant}:role:approver`)
        .to(`org:${tenant}:role:admin`)
        .emit(SOCKET_EVENTS.INCIDENT_CREATED, payload);
    },
    emitIncidentUpdated(incident, previousStatus, orgId) {
      const tenant = assertOrgId(orgId);
      const payload = IncidentUpdatedEventSchema.parse({
        incident,
        previousStatus,
        timestamp: now(),
      });
      io.to(`org:${tenant}:incident:${incident.id}`)
        .to(`org:${tenant}:role:viewer`)
        .to(`org:${tenant}:role:operator`)
        .to(`org:${tenant}:role:responder`)
        .to(`org:${tenant}:role:approver`)
        .to(`org:${tenant}:role:admin`)
        .emit(SOCKET_EVENTS.INCIDENT_UPDATED, payload);
    },
    emitAgentStep(step, orgId) {
      const tenant = assertOrgId(orgId);
      const payload = AgentStepEventSchema.parse({ step, timestamp: now() });
      io.to(`org:${tenant}:incident:${step.incidentId}`).emit(SOCKET_EVENTS.AGENT_STEP, payload);
    },
    emitChatToken({ orgId, sessionId, messageId, delta, done, citations, evidenceIds, userId }) {
      const tenant = assertOrgId(orgId);
      const payload = ChatTokenEventSchema.parse({
        sessionId,
        messageId,
        delta,
        done,
        citations,
        evidenceIds,
        timestamp: now(),
      });
      const target = userId
        ? io.to(`org:${tenant}:user:${userId}`)
        : io.to(`org:${tenant}:role:viewer`).to(`org:${tenant}:role:operator`).to(`org:${tenant}:role:admin`);
      target.emit(SOCKET_EVENTS.CHAT_TOKEN, payload);
    },
    emitActionPending(action, orgId) {
      const tenant = assertOrgId(orgId ?? action.orgId);
      const payload = ActionPendingEventSchema.parse({ action, timestamp: now() });
      // Approvals are strictly scoped to operator/approver/admin rooms (never viewers/responders)
      io.to(`org:${tenant}:role:operator`)
        .to(`org:${tenant}:role:approver`)
        .to(`org:${tenant}:role:admin`)
        .emit(SOCKET_EVENTS.ACTION_PENDING, payload);
    },
    emitActionUpdated(action, previousStatus, orgId) {
      const tenant = assertOrgId(orgId ?? action.orgId);
      const payload = ActionUpdatedEventSchema.parse({
        action,
        previousStatus,
        timestamp: now(),
      });
      io.to(`org:${tenant}:role:operator`)
        .to(`org:${tenant}:role:approver`)
        .to(`org:${tenant}:role:admin`)
        .emit(SOCKET_EVENTS.ACTION_UPDATED, payload);
    },
  };
}
