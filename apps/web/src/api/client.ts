import { env } from '@/lib/env';
import { useAuthStore } from '@/stores/authStore';
import {
  ApiClientError,
  type Action,
  type ApiError,
  type ApiKey,
  type ApproveActionPayload,
  type AuditChainVerifyResponse,
  type AuditLog,
  type AuthSessionResponse,
  type ChatHistoryResponse,
  type ChatSendResponse,
  type ConfirmFeedbackKnowledgeResponse,
  type CreateApiKeyResponse,
  type CurrentUserResponse,
  type DryRunActionInput,
  type DryRunActionResponse,
  type EvalRun,
  type Incident,
  type IncidentDetailResponse,
  type IncidentTimelineEntry,
  type KillSwitchState,
  type KnowledgeDoc,
  type KnowledgeSearchResponse,
  type ListActionsParams,
  type ListIncidentsParams,
  type ModelHealthResponse,
  type ModelOverrideRequest,
  type ModelTestRequest,
  type ModelTestResponse,
  type OrganizationSummary,
  type OverviewMetrics,
  type PaginatedResponse,
  type Postmortem,
  type Role,
  type RootCauseFeedback,
  type RootCauseFeedbackListResponse,
  type Service,
  type SubmitRootCauseFeedbackRequest,
  type TopologyResponse,
  type TotpConfirmResponse,
  type TotpSetupResponse,
  type TrustedDevice,
  type UpdateOrganizationPayload,
  type User,
  type VerifyOtpResponse,
} from './types';

import type { mockAdapter as MockAdapterType } from './mockAdapter';

let cachedMockAdapter: typeof MockAdapterType | null = null;

async function getMockAdapter(): Promise<typeof MockAdapterType> {
  if (!env.useMocks) {
    throw new Error('Mock adapter is disabled outside explicit dev/test mock mode.');
  }
  if (!cachedMockAdapter) {
    const mod = await import('./mockAdapter');
    cachedMockAdapter = mod.mockAdapter;
  }
  return cachedMockAdapter;
}

function buildQuery(params: Record<string, string | number | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') {
      sp.set(k, String(v));
    }
  }
  const str = sp.toString();
  return str ? `?${str}` : '';
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const csrfToken = useAuthStore.getState().csrfToken;
  const headers = new Headers(init.headers);
  const method = (init.method ?? 'GET').toUpperCase();
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (csrfToken && method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
    headers.set('X-CSRF-Token', csrfToken);
  }

  const res = await fetch(`${env.apiBaseUrl}${path}`, {
    ...init,
    credentials: 'include',
    headers,
  });

  if (!res.ok) {
    let parsed: ApiError | undefined;
    try {
      parsed = (await res.json()) as ApiError;
    } catch {
      parsed = undefined;
    }
    throw new ApiClientError(parsed?.error?.message ?? `Request failed (${res.status})`, {
      code: parsed?.error?.code ?? 'HTTP_ERROR',
      status: res.status,
      requestId: parsed?.error?.requestId ?? 'unknown',
      details: parsed?.error?.details,
    });
  }

  if (res.headers.get('content-type')?.includes('text/markdown')) {
    return (await res.text()) as T;
  }

  return (await res.json()) as T;
}

export const apiClient = {
  // Auth
  async createSession(idToken: string): Promise<AuthSessionResponse> {
    if (env.useMocks) return (await getMockAdapter()).createSession(idToken);
    return request<AuthSessionResponse>('/auth/session', {
      method: 'POST',
      body: JSON.stringify({ idToken }),
    });
  },

  async verifyOtp(input: {
    challengeId: string;
    code: string;
    trustDevice: boolean;
  }): Promise<VerifyOtpResponse> {
    if (env.useMocks) return (await getMockAdapter()).verifyOtp(input);
    return request<VerifyOtpResponse>('/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  async verifyLoginTotp(input: {
    challengeId: string;
    code?: string;
    recoveryCode?: string;
  }): Promise<VerifyOtpResponse> {
    if (env.useMocks) return (await getMockAdapter()).verifyLoginTotp(input);
    return request<VerifyOtpResponse>('/auth/totp/login/verify', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  async resendOtp(challengeId: string): Promise<{ sent: true; resendAfterSeconds: number }> {
    if (env.useMocks) return (await getMockAdapter()).resendOtp(challengeId);
    return request<{ sent: true; resendAfterSeconds: number }>('/auth/otp/resend', {
      method: 'POST',
      body: JSON.stringify({ challengeId }),
    });
  },

  async getCurrentUser(): Promise<CurrentUserResponse> {
    if (env.useMocks) return (await getMockAdapter()).getCurrentUser();
    return request<CurrentUserResponse>('/auth/me');
  },

  async logout(): Promise<{ ok: true }> {
    if (env.useMocks) return (await getMockAdapter()).logout();
    return request<{ ok: true }>('/auth/logout', { method: 'POST' });
  },

  // Overview, Services, Topology
  async getOverview(): Promise<OverviewMetrics> {
    if (env.useMocks) return (await getMockAdapter()).getOverview();
    return request<OverviewMetrics>('/overview');
  },

  async listServices(): Promise<PaginatedResponse<Service>> {
    if (env.useMocks) return (await getMockAdapter()).getServices();
    return request<PaginatedResponse<Service>>('/services');
  },

  async getTopology(incidentId?: string): Promise<TopologyResponse> {
    if (env.useMocks) return (await getMockAdapter()).getTopology(incidentId);
    return request<TopologyResponse>(`/topology${buildQuery({ incidentId })}`);
  },

  // Incidents
  async listIncidents(params: ListIncidentsParams = {}): Promise<PaginatedResponse<Incident>> {
    if (env.useMocks) return (await getMockAdapter()).listIncidents(params);
    return request<PaginatedResponse<Incident>>(
      `/incidents${buildQuery({
        page: params.page,
        limit: params.limit,
        status: params.status,
        severity: params.severity,
        service: params.service,
        search: params.search,
      })}`,
    );
  },

  async getIncidentDetail(id: string): Promise<IncidentDetailResponse> {
    if (env.useMocks) return (await getMockAdapter()).getIncidentDetail(id);
    return request<IncidentDetailResponse>(`/incidents/${encodeURIComponent(id)}`);
  },

  async getIncidentTimeline(id: string): Promise<IncidentTimelineEntry[]> {
    if (env.useMocks) return (await getMockAdapter()).getIncidentTimeline(id);
    const res = await request<{ items: IncidentTimelineEntry[] }>(
      `/incidents/${encodeURIComponent(id)}/timeline`,
    );
    return res.items;
  },

  async reinvestigateIncident(id: string): Promise<{ ok: true } | { incident: Incident; jobId?: string }> {
    if (env.useMocks) return (await getMockAdapter()).reinvestigateIncident(id);
    return request<{ incident: Incident; jobId?: string }>(
      `/incidents/${encodeURIComponent(id)}/reinvestigate`,
      { method: 'POST' },
    );
  },

  async resolveIncident(id: string, resolutionSummary: string): Promise<Incident> {
    if (env.useMocks) return (await getMockAdapter()).resolveIncident(id, resolutionSummary);
    const res = await request<{ incident: Incident }>(
      `/incidents/${encodeURIComponent(id)}/resolve`,
      {
        method: 'POST',
        body: JSON.stringify({ resolutionSummary }),
      },
    );
    return res.incident;
  },

  // Actions & Kill Switch
  async listActions(params: ListActionsParams = {}): Promise<PaginatedResponse<Action>> {
    if (env.useMocks) return (await getMockAdapter()).listActions(params);
    return request<PaginatedResponse<Action>>(
      `/actions${buildQuery({
        page: params.page,
        limit: params.limit,
        status: params.status,
        incidentId: params.incidentId,
        risk: params.risk,
      })}`,
    );
  },

  async dryRunAction(input: DryRunActionInput): Promise<DryRunActionResponse> {
    const email = useAuthStore.getState().user?.email ?? 'operator@opspilot.local';
    if (env.useMocks) return (await getMockAdapter()).dryRunAction(input, email);
    return request<DryRunActionResponse>('/actions/dry-run', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  async approveAction(id: string, payload?: ApproveActionPayload): Promise<Action> {
    const email = useAuthStore.getState().user?.email ?? 'approver@opspilot.local';
    if (env.useMocks) return (await getMockAdapter()).approveAction(id, email, payload);
    const res = await request<{ action: Action }>(`/actions/${encodeURIComponent(id)}/approve`, {
      method: 'POST',
      body: JSON.stringify(payload ?? {}),
    });
    return res.action;
  },

  async rejectAction(id: string, reason: string): Promise<Action> {
    const email = useAuthStore.getState().user?.email ?? 'operator@opspilot.local';
    if (env.useMocks) return (await getMockAdapter()).rejectAction(id, reason, email);
    const res = await request<{ action: Action }>(`/actions/${encodeURIComponent(id)}/reject`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
    return res.action;
  },

  async getKillSwitchState(): Promise<KillSwitchState> {
    if (env.useMocks) return (await getMockAdapter()).getKillSwitchState();
    const overview = await this.getOverview();
    return {
      enabled: overview.killSwitchActive,
      updatedBy: null,
      updatedAt: null,
      reason: overview.killSwitchActive ? 'Active on server' : '',
    };
  },

  async toggleKillSwitch(enabled: boolean, reason: string): Promise<KillSwitchState> {
    const email = useAuthStore.getState().user?.email ?? 'admin@opspilot.local';
    if (env.useMocks) return (await getMockAdapter()).toggleKillSwitch(enabled, reason, email);
    return request<KillSwitchState>('/actions/kill-switch', {
      method: 'POST',
      body: JSON.stringify({ enabled, reason }),
    });
  },

  // Chat
  async getChatHistory(sessionId: string): Promise<ChatHistoryResponse> {
    if (env.useMocks) return (await getMockAdapter()).getChatHistory(sessionId);
    return request<ChatHistoryResponse>(`/chat/${encodeURIComponent(sessionId)}`);
  },

  async sendChat(input: {
    sessionId?: string;
    incidentId?: string | null;
    message: string;
    timezone: string;
  }): Promise<ChatSendResponse> {
    if (env.useMocks) return (await getMockAdapter()).sendChat(input);
    return request<ChatSendResponse>('/chat', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  // Postmortems
  async listPostmortems(): Promise<PaginatedResponse<Postmortem>> {
    if (env.useMocks) return (await getMockAdapter()).listPostmortems();
    return request<PaginatedResponse<Postmortem>>('/postmortems');
  },

  async updatePostmortem(id: string, patch: Partial<Postmortem>): Promise<Postmortem> {
    if (env.useMocks) return (await getMockAdapter()).updatePostmortem(id, patch);
    return request<Postmortem>(`/postmortems/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },

  async exportPostmortem(id: string): Promise<string> {
    if (env.useMocks) {
      const pms = await (await getMockAdapter()).listPostmortems();
      const found = pms.items.find((p) => p.id === id);
      if (!found) throw new Error('Postmortem not found');
      const { buildPostmortemMarkdown } = await import('@/lib/exportMarkdown');
      return buildPostmortemMarkdown(found);
    }
    return request<string>(`/postmortems/${encodeURIComponent(id)}/export`, {
      headers: { Accept: 'text/markdown' },
    });
  },

  // Knowledge
  async listKnowledge(): Promise<PaginatedResponse<KnowledgeDoc>> {
    if (env.useMocks) return (await getMockAdapter()).listKnowledge();
    return request<PaginatedResponse<KnowledgeDoc>>('/knowledge');
  },

  async searchKnowledge(query: string, service?: string): Promise<KnowledgeSearchResponse> {
    if (env.useMocks) return (await getMockAdapter()).searchKnowledge(query, service);
    return request<KnowledgeSearchResponse>('/knowledge/search', {
      method: 'POST',
      body: JSON.stringify({ query, service, topK: 6 }),
    });
  },

  // Eval
  async listEvalRuns(): Promise<PaginatedResponse<EvalRun>> {
    if (env.useMocks) return (await getMockAdapter()).listEvalRuns();
    return request<PaginatedResponse<EvalRun>>('/eval/runs');
  },

  async triggerEvalRun(input: {
    label: string;
    provider?: EvalRun['config']['provider'];
    mode: 'multi_agent' | 'single_agent';
    ragEnabled: boolean;
  }): Promise<EvalRun> {
    const provider = input.provider ?? 'recorded';
    if (env.useMocks) {
      return (await getMockAdapter()).triggerEvalRun(
        input.label,
        input.mode,
        input.ragEnabled,
        provider,
      );
    }
    const res = await request<{ run: EvalRun }>('/eval/runs', {
      method: 'POST',
      body: JSON.stringify({
        label: input.label,
        provider,
        mode: input.mode,
        ragEnabled: input.ragEnabled,
      }),
    });
    return res.run;
  },

  // Admin: Users, API Keys, Audit, Trusted Devices
  async listUsers(): Promise<PaginatedResponse<User>> {
    if (env.useMocks) return (await getMockAdapter()).listUsers();
    return request<PaginatedResponse<User>>('/users');
  },

  async updateUserRole(userId: string, role: Role): Promise<User> {
    if (env.useMocks) return (await getMockAdapter()).updateUserRole(userId, role);
    const res = await request<{ user: User }>(`/users/${encodeURIComponent(userId)}/role`, {
      method: 'PATCH',
      body: JSON.stringify({ role }),
    });
    return res.user;
  },

  async listApiKeys(): Promise<PaginatedResponse<ApiKey>> {
    if (env.useMocks) return (await getMockAdapter()).listApiKeys();
    return request<PaginatedResponse<ApiKey>>('/api-keys');
  },

  async createApiKey(name: string, scopes: ApiKey['scopes']): Promise<CreateApiKeyResponse> {
    if (env.useMocks) return (await getMockAdapter()).createApiKey(name, scopes);
    return request<CreateApiKeyResponse>('/api-keys', {
      method: 'POST',
      body: JSON.stringify({ name, scopes }),
    });
  },

  async revokeApiKey(id: string): Promise<ApiKey> {
    if (env.useMocks) return (await getMockAdapter()).revokeApiKey(id);
    const res = await request<{ apiKey: ApiKey }>(`/api-keys/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    return res.apiKey;
  },

  async listAuditLogs(): Promise<PaginatedResponse<AuditLog>> {
    if (env.useMocks) return (await getMockAdapter()).listAuditLogs();
    return request<PaginatedResponse<AuditLog>>('/audit');
  },

  async listTrustedDevices(): Promise<TrustedDevice[]> {
    if (env.useMocks) return (await getMockAdapter()).listTrustedDevices();
    const res = await request<{ items: TrustedDevice[] }>('/auth/trusted-devices');
    return res.items;
  },

  async revokeTrustedDevice(id: string): Promise<TrustedDevice[]> {
    if (env.useMocks) return (await getMockAdapter()).revokeTrustedDevice(id);
    const res = await request<{ items: TrustedDevice[] }>(
      `/auth/trusted-devices/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
    );
    return res.items;
  },

  // TOTP Authenticator & Recovery Codes
  async setupTotp(): Promise<TotpSetupResponse> {
    if (env.useMocks) return (await getMockAdapter()).setupTotp();
    return request<TotpSetupResponse>('/auth/totp/setup', { method: 'POST' });
  },

  async cancelTotp(): Promise<{ cancelled: true; invalidatedPending?: boolean }> {
    if (env.useMocks) return (await getMockAdapter()).cancelTotp();
    return request<{ cancelled: true; invalidatedPending?: boolean }>('/auth/totp/cancel', {
      method: 'POST',
    });
  },

  async confirmTotp(code: string): Promise<TotpConfirmResponse> {
    if (env.useMocks) return (await getMockAdapter()).confirmTotp(code);
    return request<TotpConfirmResponse>('/auth/totp/confirm', {
      method: 'POST',
      body: JSON.stringify({ code }),
    });
  },

  async verifyTotp(code: string): Promise<{ valid: boolean }> {
    if (env.useMocks) return (await getMockAdapter()).verifyTotp(code);
    return request<{ valid: boolean }>('/auth/totp/verify', {
      method: 'POST',
      body: JSON.stringify({ code }),
    });
  },

  async verifyTotpRecovery(code: string): Promise<{ valid: boolean }> {
    if (env.useMocks) return { valid: code.trim().length >= 8 };
    return request<{ valid: boolean }>('/auth/totp/recovery', {
      method: 'POST',
      body: JSON.stringify({ recoveryCode: code }),
    });
  },

  // Audit Chain Verification & Org Context
  async verifyAuditChain(): Promise<AuditChainVerifyResponse> {
    if (env.useMocks) return (await getMockAdapter()).verifyAuditChain();
    return request<AuditChainVerifyResponse>('/audit/verify');
  },

  async getOrganization(): Promise<OrganizationSummary> {
    if (env.useMocks) return (await getMockAdapter()).getOrganization();
    return request<OrganizationSummary>('/orgs/current');
  },

  async updateOrganization(patch: UpdateOrganizationPayload): Promise<OrganizationSummary> {
    if (env.useMocks) return (await getMockAdapter()).updateOrganization(patch);
    return request<OrganizationSummary>('/orgs/current', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },

  // Admin: Model Health, Probes, Failover Switches & Manual Overrides
  async getModelHealth(): Promise<ModelHealthResponse> {
    if (env.useMocks) return (await getMockAdapter()).getModelHealth();
    return request<ModelHealthResponse>('/models/health');
  },

  async testModel(input: ModelTestRequest): Promise<ModelTestResponse> {
    if (env.useMocks) return (await getMockAdapter()).testModel(input);
    return request<ModelTestResponse>('/models/test', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  async overrideModel(input: ModelOverrideRequest): Promise<ModelHealthResponse> {
    const actorEmail = useAuthStore.getState().user?.email ?? 'admin@opspilot.local';
    if (env.useMocks) return (await getMockAdapter()).overrideModel(input, actorEmail);
    return request<ModelHealthResponse>('/models/override', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  async syncModelCatalog(): Promise<ModelHealthResponse> {
    if (env.useMocks) return (await getMockAdapter()).syncModelCatalog();
    return request<ModelHealthResponse>('/models/sync', {
      method: 'POST',
    });
  },

  // Root-Cause Feedback & Knowledge Confirmation
  async listIncidentFeedback(incidentId: string): Promise<RootCauseFeedbackListResponse> {
    if (env.useMocks) return (await getMockAdapter()).listIncidentFeedback(incidentId);
    return request<RootCauseFeedbackListResponse>(
      `/incidents/${encodeURIComponent(incidentId)}/feedback`,
    );
  },

  async submitIncidentFeedback(
    incidentId: string,
    input: SubmitRootCauseFeedbackRequest,
  ): Promise<RootCauseFeedback> {
    const actorEmail = useAuthStore.getState().user?.email ?? 'responder@opspilot.local';
    if (env.useMocks) {
      return (await getMockAdapter()).submitIncidentFeedback(incidentId, input, actorEmail);
    }
    const res = await request<RootCauseFeedback | { feedback: RootCauseFeedback }>(
      `/incidents/${encodeURIComponent(incidentId)}/feedback`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
    );
    return 'feedback' in res ? res.feedback : res;
  },

  async confirmFeedbackKnowledge(
    incidentId: string,
    feedbackId: string,
  ): Promise<ConfirmFeedbackKnowledgeResponse> {
    const actorEmail = useAuthStore.getState().user?.email ?? 'approver@opspilot.local';
    if (env.useMocks) {
      return (await getMockAdapter()).confirmFeedbackKnowledge(
        incidentId,
        feedbackId,
        actorEmail,
      );
    }
    return request<ConfirmFeedbackKnowledgeResponse>(
      `/incidents/${encodeURIComponent(incidentId)}/feedback/${encodeURIComponent(feedbackId)}/confirm-knowledge`,
      { method: 'POST' },
    );
  },
};
