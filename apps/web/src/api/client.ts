import { env } from '@/lib/env';
import { useAuthStore } from '@/stores/authStore';
import { mockAdapter } from './mockAdapter';
import {
  ApiClientError,
  type Action,
  type ApiError,
  type ApiKey,
  type ApproveActionPayload,
  type AuditChainVerifyResponse,
  type AuditLog,
  type AuthSessionResponse,
  type ChatSendResponse,
  type CreateApiKeyResponse,
  type CurrentUserResponse,
  type EvalRun,
  type Incident,
  type IncidentDetailResponse,
  type IncidentTimelineEntry,
  type KillSwitchState,
  type KnowledgeDoc,
  type KnowledgeSearchResponse,
  type ListActionsParams,
  type ListIncidentsParams,
  type OrganizationSummary,
  type OverviewMetrics,
  type PaginatedResponse,
  type Postmortem,
  type Role,
  type Service,
  type TopologyResponse,
  type TotpConfirmResponse,
  type TotpSetupResponse,
  type TrustedDevice,
  type User,
  type VerifyOtpResponse,
} from './types';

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
    if (env.useMocks) return mockAdapter.createSession(idToken);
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
    if (env.useMocks) return mockAdapter.verifyOtp(input);
    return request<VerifyOtpResponse>('/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  async resendOtp(challengeId: string): Promise<{ sent: true; resendAfterSeconds: number }> {
    if (env.useMocks) return mockAdapter.resendOtp(challengeId);
    return request<{ sent: true; resendAfterSeconds: number }>('/auth/otp/resend', {
      method: 'POST',
      body: JSON.stringify({ challengeId }),
    });
  },

  async getCurrentUser(): Promise<CurrentUserResponse> {
    if (env.useMocks) return mockAdapter.getCurrentUser();
    return request<CurrentUserResponse>('/auth/me');
  },

  async logout(): Promise<{ ok: true }> {
    if (env.useMocks) return mockAdapter.logout();
    return request<{ ok: true }>('/auth/logout', { method: 'POST' });
  },

  // Overview, Services, Topology
  async getOverview(): Promise<OverviewMetrics> {
    if (env.useMocks) return mockAdapter.getOverview();
    return request<OverviewMetrics>('/overview');
  },

  async listServices(): Promise<PaginatedResponse<Service>> {
    if (env.useMocks) return mockAdapter.getServices();
    return request<PaginatedResponse<Service>>('/services');
  },

  async getTopology(incidentId?: string): Promise<TopologyResponse> {
    if (env.useMocks) return mockAdapter.getTopology(incidentId);
    return request<TopologyResponse>(`/topology${buildQuery({ incidentId })}`);
  },

  // Incidents
  async listIncidents(params: ListIncidentsParams = {}): Promise<PaginatedResponse<Incident>> {
    if (env.useMocks) return mockAdapter.listIncidents(params);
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
    if (env.useMocks) return mockAdapter.getIncidentDetail(id);
    return request<IncidentDetailResponse>(`/incidents/${encodeURIComponent(id)}`);
  },

  async getIncidentTimeline(id: string): Promise<IncidentTimelineEntry[]> {
    if (env.useMocks) return mockAdapter.getIncidentTimeline(id);
    const res = await request<{ items: IncidentTimelineEntry[] }>(
      `/incidents/${encodeURIComponent(id)}/timeline`,
    );
    return res.items;
  },

  async reinvestigateIncident(id: string): Promise<{ ok: true }> {
    if (env.useMocks) return mockAdapter.reinvestigateIncident(id);
    return request<{ ok: true }>(`/incidents/${encodeURIComponent(id)}/reinvestigate`, {
      method: 'POST',
    });
  },

  async resolveIncident(id: string, resolutionSummary: string): Promise<Incident> {
    if (env.useMocks) return mockAdapter.resolveIncident(id, resolutionSummary);
    return request<Incident>(`/incidents/${encodeURIComponent(id)}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ resolutionSummary }),
    });
  },

  // Actions & Kill Switch
  async listActions(params: ListActionsParams = {}): Promise<PaginatedResponse<Action>> {
    if (env.useMocks) return mockAdapter.listActions(params);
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

  async approveAction(id: string, payload?: ApproveActionPayload): Promise<Action> {
    const email = useAuthStore.getState().user?.email ?? 'approver@opspilot.local';
    if (env.useMocks) return mockAdapter.approveAction(id, email, payload);
    const res = await request<{ action: Action }>(`/actions/${encodeURIComponent(id)}/approve`, {
      method: 'POST',
      body: JSON.stringify(payload ?? {}),
    });
    return res.action;
  },

  async rejectAction(id: string, reason: string): Promise<Action> {
    const email = useAuthStore.getState().user?.email ?? 'operator@opspilot.local';
    if (env.useMocks) return mockAdapter.rejectAction(id, reason, email);
    const res = await request<{ action: Action }>(`/actions/${encodeURIComponent(id)}/reject`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
    return res.action;
  },

  async getKillSwitchState(): Promise<KillSwitchState> {
    if (env.useMocks) return mockAdapter.getKillSwitchState();
    const overview = await this.getOverview();
    return {
      enabled: overview.killSwitchActive,
      updatedBy: 'server',
      updatedAt: new Date().toISOString(),
      reason: overview.killSwitchActive ? 'Active on backend' : 'Operational',
    };
  },

  async toggleKillSwitch(enabled: boolean, reason: string): Promise<KillSwitchState> {
    const email = useAuthStore.getState().user?.email ?? 'admin@opspilot.local';
    if (env.useMocks) return mockAdapter.toggleKillSwitch(enabled, reason, email);
    return request<KillSwitchState>('/actions/kill-switch', {
      method: 'POST',
      body: JSON.stringify({ enabled, reason }),
    });
  },

  // Chat
  async sendChat(input: {
    sessionId?: string;
    incidentId?: string | null;
    message: string;
    timezone: string;
  }): Promise<ChatSendResponse> {
    if (env.useMocks) return mockAdapter.sendChat(input);
    return request<ChatSendResponse>('/chat', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  // Postmortems
  async listPostmortems(): Promise<PaginatedResponse<Postmortem>> {
    if (env.useMocks) return mockAdapter.listPostmortems();
    return request<PaginatedResponse<Postmortem>>('/postmortems');
  },

  async updatePostmortem(id: string, patch: Partial<Postmortem>): Promise<Postmortem> {
    if (env.useMocks) return mockAdapter.updatePostmortem(id, patch);
    return request<Postmortem>(`/postmortems/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },

  // Knowledge
  async listKnowledge(): Promise<PaginatedResponse<KnowledgeDoc>> {
    if (env.useMocks) return mockAdapter.listKnowledge();
    return request<PaginatedResponse<KnowledgeDoc>>('/knowledge');
  },

  async searchKnowledge(query: string, service?: string): Promise<KnowledgeSearchResponse> {
    if (env.useMocks) return mockAdapter.searchKnowledge(query, service);
    return request<KnowledgeSearchResponse>('/knowledge/search', {
      method: 'POST',
      body: JSON.stringify({ query, service, topK: 6 }),
    });
  },

  // Eval
  async listEvalRuns(): Promise<PaginatedResponse<EvalRun>> {
    if (env.useMocks) return mockAdapter.listEvalRuns();
    return request<PaginatedResponse<EvalRun>>('/eval/runs');
  },

  async triggerEvalRun(input: {
    label: string;
    mode: 'multi_agent' | 'single_agent';
    ragEnabled: boolean;
  }): Promise<EvalRun> {
    if (env.useMocks) return mockAdapter.triggerEvalRun(input.label, input.mode, input.ragEnabled);
    return request<EvalRun>('/eval/runs', {
      method: 'POST',
      body: JSON.stringify({
        label: input.label,
        provider: 'recorded',
        mode: input.mode,
        ragEnabled: input.ragEnabled,
      }),
    });
  },

  // Admin: Users, API Keys, Audit, Trusted Devices
  async listUsers(): Promise<PaginatedResponse<User>> {
    if (env.useMocks) return mockAdapter.listUsers();
    return request<PaginatedResponse<User>>('/users');
  },

  async updateUserRole(userId: string, role: Role): Promise<User> {
    if (env.useMocks) return mockAdapter.updateUserRole(userId, role);
    return request<User>(`/users/${encodeURIComponent(userId)}/role`, {
      method: 'PATCH',
      body: JSON.stringify({ role }),
    });
  },

  async listApiKeys(): Promise<PaginatedResponse<ApiKey>> {
    if (env.useMocks) return mockAdapter.listApiKeys();
    return request<PaginatedResponse<ApiKey>>('/api-keys');
  },

  async createApiKey(name: string, scopes: ApiKey['scopes']): Promise<CreateApiKeyResponse> {
    if (env.useMocks) return mockAdapter.createApiKey(name, scopes);
    return request<CreateApiKeyResponse>('/api-keys', {
      method: 'POST',
      body: JSON.stringify({ name, scopes }),
    });
  },

  async revokeApiKey(id: string): Promise<ApiKey> {
    if (env.useMocks) return mockAdapter.revokeApiKey(id);
    return request<ApiKey>(`/api-keys/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  async listAuditLogs(): Promise<PaginatedResponse<AuditLog>> {
    if (env.useMocks) return mockAdapter.listAuditLogs();
    return request<PaginatedResponse<AuditLog>>('/audit');
  },

  async listTrustedDevices(): Promise<TrustedDevice[]> {
    if (env.useMocks) return mockAdapter.listTrustedDevices();
    const res = await request<{ items: TrustedDevice[] }>('/auth/trusted-devices');
    return res.items;
  },

  async revokeTrustedDevice(id: string): Promise<TrustedDevice[]> {
    if (env.useMocks) return mockAdapter.revokeTrustedDevice(id);
    const res = await request<{ items: TrustedDevice[] }>(
      `/auth/trusted-devices/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
    );
    return res.items;
  },

  // TOTP Authenticator & Recovery Codes
  async setupTotp(): Promise<TotpSetupResponse> {
    if (env.useMocks) return mockAdapter.setupTotp();
    return request<TotpSetupResponse>('/auth/totp/setup', { method: 'POST' });
  },

  async confirmTotp(code: string): Promise<TotpConfirmResponse> {
    if (env.useMocks) return mockAdapter.confirmTotp(code);
    return request<TotpConfirmResponse>('/auth/totp/confirm', {
      method: 'POST',
      body: JSON.stringify({ code }),
    });
  },

  async verifyTotp(code: string): Promise<{ valid: boolean }> {
    if (env.useMocks) return mockAdapter.verifyTotp(code);
    return request<{ valid: boolean }>('/auth/totp/verify', {
      method: 'POST',
      body: JSON.stringify({ code }),
    });
  },

  async verifyTotpRecovery(code: string): Promise<{ valid: boolean }> {
    if (env.useMocks) return { valid: code.trim().length > 0 };
    return request<{ valid: boolean }>('/auth/totp/recovery', {
      method: 'POST',
      body: JSON.stringify({ code }),
    });
  },

  // Audit Chain Verification & Org Context
  async verifyAuditChain(): Promise<AuditChainVerifyResponse> {
    if (env.useMocks) return mockAdapter.verifyAuditChain();
    return request<AuditChainVerifyResponse>('/audit/verify');
  },

  async getOrganization(): Promise<OrganizationSummary> {
    if (env.useMocks) return mockAdapter.getOrganization();
    return request<OrganizationSummary>('/org');
  },
};
