import { io, type Socket } from 'socket.io-client';
import type { QueryClient } from '@tanstack/react-query';
import {
  SOCKET_EVENTS,
  type AgentStepEvent,
  type ActionPendingEvent,
  type ActionUpdatedEvent,
  type ChatTokenEvent,
  type ClientToServerEvents,
  type IncidentCreatedEvent,
  type IncidentUpdatedEvent,
  type ServerToClientEvents,
} from '@opspilot/shared/contracts';
import { env } from './env';
import type { Action, IncidentDetailResponse, PaginatedResponse } from '@/api/types';

export type OpsPilotSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

let socketInstance: OpsPilotSocket | null = null;
const activeIncidentSubscriptions = new Set<string>();
const chatTokenListeners = new Set<(payload: ChatTokenEvent) => void>();

/**
 * Shared Socket.IO client adhering strictly to @opspilot/shared contracts.
 * In mock mode (VITE_USE_MOCKS=true) external socket connection is skipped.
 */
export function getSocket(): OpsPilotSocket | null {
  if (env.useMocks) return null;
  if (!socketInstance) {
    socketInstance = io(env.wsUrl, {
      withCredentials: true,
      autoConnect: false,
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: 8,
      reconnectionDelay: 1200,
      reconnectionDelayMax: 8000,
    });

    // Re-subscribe to active incident rooms automatically after reconnect
    socketInstance.on('connect', () => {
      for (const incidentId of activeIncidentSubscriptions) {
        socketInstance?.emit(SOCKET_EVENTS.CLIENT_SUBSCRIBE_INCIDENT, incidentId);
      }
    });
  }
  return socketInstance;
}

export function connectSocket(): OpsPilotSocket | null {
  const socket = getSocket();
  if (!socket) return null;
  if (!socket.connected) {
    socket.connect();
  }
  return socket;
}

export function subscribeIncident(incidentId: string): void {
  if (!incidentId) return;
  activeIncidentSubscriptions.add(incidentId);
  const socket = getSocket();
  if (socket?.connected) {
    socket.emit(SOCKET_EVENTS.CLIENT_SUBSCRIBE_INCIDENT, incidentId);
  }
}

export function unsubscribeIncident(incidentId: string): void {
  if (!incidentId) return;
  activeIncidentSubscriptions.delete(incidentId);
  const socket = getSocket();
  if (socket?.connected) {
    socket.emit(SOCKET_EVENTS.CLIENT_UNSUBSCRIBE_INCIDENT, incidentId);
  }
}

export function onChatToken(listener: (payload: ChatTokenEvent) => void): () => void {
  chatTokenListeners.add(listener);
  return () => {
    chatTokenListeners.delete(listener);
  };
}

export function emitChatTokenLocal(payload: ChatTokenEvent): void {
  for (const listener of chatTokenListeners) {
    listener(payload);
  }
}

/**
 * Immediately tears down Socket.IO connection and clears room subscriptions (MUST run on logout).
 */
export function disconnectSocket(): void {
  activeIncidentSubscriptions.clear();
  if (socketInstance) {
    socketInstance.removeAllListeners();
    socketInstance.disconnect();
    socketInstance = null;
  }
}

/**
 * Attaches live Socket.IO event listeners that keep TanStack Query cache synchronized.
 * Returns a cleanup function that detaches only these listeners.
 */
export function bindRealtimeQuerySync(
  socket: OpsPilotSocket,
  queryClient: QueryClient,
  options?: { onIncidentCreated?: (payload: IncidentCreatedEvent) => void },
): () => void {
  const handleIncidentCreated = (payload: IncidentCreatedEvent) => {
    void queryClient.invalidateQueries({ queryKey: ['incidents'] });
    void queryClient.invalidateQueries({ queryKey: ['overview'] });
    void queryClient.invalidateQueries({ queryKey: ['topology'] });
    options?.onIncidentCreated?.(payload);
  };

  const handleIncidentUpdated = (payload: IncidentUpdatedEvent) => {
    const incidentId = payload.incident.id;
    queryClient.setQueryData<IncidentDetailResponse>(['incident', incidentId], (prev) =>
      prev ? { ...prev, incident: payload.incident } : prev,
    );
    void queryClient.invalidateQueries({ queryKey: ['incidents'] });
    void queryClient.invalidateQueries({ queryKey: ['overview'] });
    void queryClient.invalidateQueries({ queryKey: ['topology'] });
  };

  const handleAgentStep = (payload: AgentStepEvent) => {
    const { step } = payload;
    queryClient.setQueryData<IncidentDetailResponse>(['incident', step.incidentId], (prev) => {
      if (!prev) return prev;
      const existingIdx = prev.agentSteps.findIndex((s) => s.id === step.id);
      const nextSteps =
        existingIdx >= 0
          ? prev.agentSteps.map((s, idx) => (idx === existingIdx ? step : s))
          : [...prev.agentSteps, step];
      nextSteps.sort((a, b) => a.stepIndex - b.stepIndex);
      return { ...prev, agentSteps: nextSteps };
    });
  };

  const handleChatToken = (payload: ChatTokenEvent) => {
    emitChatTokenLocal(payload);
  };

  const handleActionPending = (payload: ActionPendingEvent) => {
    const { action } = payload;
    queryClient.setQueryData<IncidentDetailResponse>(['incident', action.incidentId], (prev) => {
      if (!prev) return prev;
      const exists = prev.actions.some((a) => a.id === action.id);
      return {
        ...prev,
        actions: exists
          ? prev.actions.map((a) => (a.id === action.id ? action : a))
          : [action, ...prev.actions],
      };
    });
    void queryClient.invalidateQueries({ queryKey: ['actions'] });
    void queryClient.invalidateQueries({ queryKey: ['overview'] });
  };

  const handleActionUpdated = (payload: ActionUpdatedEvent) => {
    const { action } = payload;
    queryClient.setQueryData<IncidentDetailResponse>(['incident', action.incidentId], (prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        actions: prev.actions.map((a) => (a.id === action.id ? action : a)),
      };
    });
    queryClient.setQueriesData<PaginatedResponse<Action>>(
      { queryKey: ['actions'] },
      (prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          items: prev.items.map((a) => (a.id === action.id ? action : a)),
        };
      },
    );
    void queryClient.invalidateQueries({ queryKey: ['actions'] });
    void queryClient.invalidateQueries({ queryKey: ['overview'] });
  };

  socket.on(SOCKET_EVENTS.INCIDENT_CREATED, handleIncidentCreated);
  socket.on(SOCKET_EVENTS.INCIDENT_UPDATED, handleIncidentUpdated);
  socket.on(SOCKET_EVENTS.AGENT_STEP, handleAgentStep);
  socket.on(SOCKET_EVENTS.CHAT_TOKEN, handleChatToken);
  socket.on(SOCKET_EVENTS.ACTION_PENDING, handleActionPending);
  socket.on(SOCKET_EVENTS.ACTION_UPDATED, handleActionUpdated);

  return () => {
    socket.off(SOCKET_EVENTS.INCIDENT_CREATED, handleIncidentCreated);
    socket.off(SOCKET_EVENTS.INCIDENT_UPDATED, handleIncidentUpdated);
    socket.off(SOCKET_EVENTS.AGENT_STEP, handleAgentStep);
    socket.off(SOCKET_EVENTS.CHAT_TOKEN, handleChatToken);
    socket.off(SOCKET_EVENTS.ACTION_PENDING, handleActionPending);
    socket.off(SOCKET_EVENTS.ACTION_UPDATED, handleActionUpdated);
  };
}

export { SOCKET_EVENTS };
