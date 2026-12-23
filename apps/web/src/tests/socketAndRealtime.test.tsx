import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import type { AgentStep, ChatTokenEvent } from '@opspilot/shared';
import { SOCKET_EVENTS } from '@opspilot/shared/contracts';

const mockSocketHandlers = new Map<string, Array<(...args: unknown[]) => void>>();
const mockSocket = {
  connected: true,
  connect: vi.fn(),
  disconnect: vi.fn(),
  emit: vi.fn(),
  on: vi.fn((event: string, fn: (...args: unknown[]) => void) => {
    const list = mockSocketHandlers.get(event) ?? [];
    list.push(fn);
    mockSocketHandlers.set(event, list);
  }),
  off: vi.fn((event: string, fn: (...args: unknown[]) => void) => {
    const list = mockSocketHandlers.get(event) ?? [];
    mockSocketHandlers.set(
      event,
      list.filter((item) => item !== fn),
    );
  }),
  removeAllListeners: vi.fn(() => {
    mockSocketHandlers.clear();
  }),
};

function triggerMockEvent(event: string, payload: unknown) {
  for (const fn of mockSocketHandlers.get(event) ?? []) {
    fn(payload);
  }
}

vi.mock('socket.io-client', () => ({
  io: vi.fn(() => mockSocket),
}));

vi.mock('@/lib/env', () => ({
  env: {
    apiBaseUrl: 'http://localhost:4001/api/v1',
    wsUrl: 'http://localhost:4001',
    useMocks: false,
    firebase: { apiKey: '', authDomain: '', projectId: '', appId: '' },
    isFirebaseConfigured: false,
  },
}));

import {
  bindRealtimeQuerySync,
  connectSocket,
  disconnectSocket,
  onChatToken,
  subscribeIncident,
  unsubscribeIncident,
} from '@/lib/socket';
import { useAuthStore } from '@/stores/authStore';
import { apiClient } from '@/api/client';
import { SEED_MOCK_INCIDENTS } from '@/api/mockData';
import { seedAuthSession } from './testUtils';

describe('Socket.IO Realtime Sync, Logout Disconnect & CSRF Header', () => {
  beforeEach(() => {
    mockSocketHandlers.clear();
    vi.clearAllMocks();
    mockSocket.connected = true;
    disconnectSocket();
    seedAuthSession('admin');
  });

  it('disconnects Socket.IO immediately when clearSession (logout) is called', () => {
    connectSocket();
    subscribeIncident('inc-live-001');
    expect(mockSocket.emit).toHaveBeenCalledWith(
      SOCKET_EVENTS.CLIENT_SUBSCRIBE_INCIDENT,
      'inc-live-001',
    );

    useAuthStore.getState().clearSession();

    expect(mockSocket.removeAllListeners).toHaveBeenCalled();
    expect(mockSocket.disconnect).toHaveBeenCalled();
  });

  it('unsubscribes and re-subscribes incident rooms across reconnects', () => {
    connectSocket();
    subscribeIncident('inc-live-42');
    unsubscribeIncident('inc-live-42');
    expect(mockSocket.emit).toHaveBeenCalledWith(
      SOCKET_EVENTS.CLIENT_UNSUBSCRIBE_INCIDENT,
      'inc-live-42',
    );

    subscribeIncident('inc-live-99');
    mockSocket.emit.mockClear();
    triggerMockEvent('connect', undefined);
    expect(mockSocket.emit).toHaveBeenCalledWith(
      SOCKET_EVENTS.CLIENT_SUBSCRIBE_INCIDENT,
      'inc-live-99',
    );
  });

  it('updates TanStack Query cache on live agent.step and streams chat.token', () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(['incident', 'inc-mock-001'], {
      incident: SEED_MOCK_INCIDENTS[0]!,
      evidence: [],
      hypotheses: [],
      agentSteps: [],
      actions: [],
      postmortemId: null,
    });

    const socket = connectSocket()!;
    const unbind = bindRealtimeQuerySync(socket, queryClient);

    const liveStep: AgentStep = {
      id: 'step-live-1',
      incidentId: 'inc-mock-001',
      agent: 'logs',
      provider: 'ollama',
      model: 'qwen2.5-coder:7b',
      tool: 'loki.query',
      outputSummary: 'Detected 504 timeout burst on checkout.',
      tokens: 312,
      latencyMs: 840,
      status: 'succeeded',
      stepIndex: 1,
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
    };

    triggerMockEvent(SOCKET_EVENTS.AGENT_STEP, {
      step: liveStep,
      timestamp: new Date().toISOString(),
    });

    const cached = queryClient.getQueryData<{ agentSteps: AgentStep[] }>([
      'incident',
      'inc-mock-001',
    ]);
    expect(cached?.agentSteps).toHaveLength(1);
    expect(cached?.agentSteps[0]?.provider).toBe('ollama');
    expect(cached?.agentSteps[0]?.model).toBe('qwen2.5-coder:7b');

    const receivedTokens: ChatTokenEvent[] = [];
    const offChat = onChatToken((evt) => receivedTokens.push(evt));

    triggerMockEvent(SOCKET_EVENTS.CHAT_TOKEN, {
      sessionId: 'sess-1',
      messageId: 'msg-1',
      delta: 'Checkout spike ',
      done: false,
      timestamp: new Date().toISOString(),
    });
    triggerMockEvent(SOCKET_EVENTS.CHAT_TOKEN, {
      sessionId: 'sess-1',
      messageId: 'msg-1',
      delta: 'traced to deploy.',
      done: true,
      timestamp: new Date().toISOString(),
    });

    expect(receivedTokens.map((t) => t.delta).join('')).toBe('Checkout spike traced to deploy.');
    expect(receivedTokens[1]?.done).toBe(true);

    offChat();
    unbind();
  });

  it('attaches X-CSRF-Token header and credentials on state-changing live API requests', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await apiClient.reinvestigateIncident('inc-live-01');

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe('http://localhost:4001/api/v1/incidents/inc-live-01/reinvestigate');
    expect(init?.credentials).toBe('include');
    expect(new Headers(init?.headers).get('X-CSRF-Token')).toBe(
      'test-csrf-token-0123456789abcdef',
    );
    fetchSpy.mockRestore();
  });
});
