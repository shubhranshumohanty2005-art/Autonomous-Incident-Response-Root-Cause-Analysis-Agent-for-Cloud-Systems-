import { z } from 'zod';
import { EntityIdSchema, IsoDateStringSchema } from '../schemas/common.js';
import {
  ActionSchema,
  AgentStepSchema,
  IncidentSchema,
  KnowledgeCitationSchema,
} from '../schemas/entities.js';

/** Exact Socket.IO event names shared between API server and React client. */
export const SOCKET_EVENTS = {
  INCIDENT_CREATED: 'incident.created',
  INCIDENT_UPDATED: 'incident.updated',
  AGENT_STEP: 'agent.step',
  CHAT_TOKEN: 'chat.token',
  ACTION_PENDING: 'action.pending',
  ACTION_UPDATED: 'action.updated',
  CLIENT_SUBSCRIBE_INCIDENT: 'incident.subscribe',
  CLIENT_UNSUBSCRIBE_INCIDENT: 'incident.unsubscribe',
} as const;

export const IncidentCreatedEventSchema = z.object({
  incident: IncidentSchema,
  timestamp: IsoDateStringSchema,
});
export type IncidentCreatedEvent = z.infer<typeof IncidentCreatedEventSchema>;

export const IncidentUpdatedEventSchema = z.object({
  incident: IncidentSchema,
  previousStatus: IncidentSchema.shape.status.optional(),
  timestamp: IsoDateStringSchema,
});
export type IncidentUpdatedEvent = z.infer<typeof IncidentUpdatedEventSchema>;

export const AgentStepEventSchema = z.object({
  step: AgentStepSchema,
  timestamp: IsoDateStringSchema,
});
export type AgentStepEvent = z.infer<typeof AgentStepEventSchema>;

export const ChatTokenEventSchema = z.object({
  sessionId: EntityIdSchema,
  messageId: EntityIdSchema,
  delta: z.string(),
  done: z.boolean(),
  citations: z.array(KnowledgeCitationSchema).optional(),
  evidenceIds: z.array(EntityIdSchema).optional(),
  timestamp: IsoDateStringSchema,
});
export type ChatTokenEvent = z.infer<typeof ChatTokenEventSchema>;

export const ActionPendingEventSchema = z.object({
  action: ActionSchema,
  timestamp: IsoDateStringSchema,
});
export type ActionPendingEvent = z.infer<typeof ActionPendingEventSchema>;

export const ActionUpdatedEventSchema = z.object({
  action: ActionSchema,
  previousStatus: ActionSchema.shape.status.optional(),
  timestamp: IsoDateStringSchema,
});
export type ActionUpdatedEvent = z.infer<typeof ActionUpdatedEventSchema>;

export interface ServerToClientEvents {
  [SOCKET_EVENTS.INCIDENT_CREATED]: (payload: IncidentCreatedEvent) => void;
  [SOCKET_EVENTS.INCIDENT_UPDATED]: (payload: IncidentUpdatedEvent) => void;
  [SOCKET_EVENTS.AGENT_STEP]: (payload: AgentStepEvent) => void;
  [SOCKET_EVENTS.CHAT_TOKEN]: (payload: ChatTokenEvent) => void;
  [SOCKET_EVENTS.ACTION_PENDING]: (payload: ActionPendingEvent) => void;
  [SOCKET_EVENTS.ACTION_UPDATED]: (payload: ActionUpdatedEvent) => void;
}

export interface ClientToServerEvents {
  [SOCKET_EVENTS.CLIENT_SUBSCRIBE_INCIDENT]: (incidentId: string) => void;
  [SOCKET_EVENTS.CLIENT_UNSUBSCRIBE_INCIDENT]: (incidentId: string) => void;
}
