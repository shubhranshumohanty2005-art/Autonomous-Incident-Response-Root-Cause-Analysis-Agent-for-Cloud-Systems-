import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from './client';
import type {
  ApiKey,
  ApproveActionPayload,
  DryRunActionInput,
  EvalRun,
  ListActionsParams,
  ListIncidentsParams,
  ModelOverrideRequest,
  ModelTestRequest,
  Postmortem,
  Role,
  SubmitRootCauseFeedbackRequest,
  UpdateOrganizationPayload,
} from './types';
import { useAuthStore } from '@/stores/authStore';
import { useUiStore } from '@/stores/uiStore';

export const queryKeys = {
  overview: ['overview'] as const,
  services: ['services'] as const,
  topology: (incidentId?: string) => ['topology', incidentId ?? 'default'] as const,
  incidents: (params: ListIncidentsParams) => ['incidents', params] as const,
  incidentDetail: (id: string) => ['incident', id] as const,
  incidentTimeline: (id: string) => ['incident-timeline', id] as const,
  incidentFeedback: (id: string) => ['incident-feedback', id] as const,
  actions: (params: ListActionsParams) => ['actions', params] as const,
  killSwitch: ['kill-switch'] as const,
  postmortems: ['postmortems'] as const,
  knowledge: ['knowledge'] as const,
  evalRuns: ['eval-runs'] as const,
  users: ['users'] as const,
  apiKeys: ['api-keys'] as const,
  auditLogs: ['audit-logs'] as const,
  trustedDevices: ['trusted-devices'] as const,
  organization: ['organization'] as const,
  modelHealth: ['model-health'] as const,
};

export function useOverviewQuery() {
  return useQuery({
    queryKey: queryKeys.overview,
    queryFn: () => apiClient.getOverview(),
    staleTime: 15_000,
  });
}

export function useServicesQuery() {
  return useQuery({
    queryKey: queryKeys.services,
    queryFn: () => apiClient.listServices(),
  });
}

export function useTopologyQuery(incidentId?: string) {
  return useQuery({
    queryKey: queryKeys.topology(incidentId),
    queryFn: () => apiClient.getTopology(incidentId),
  });
}

export function useIncidentsQuery(params: ListIncidentsParams = {}) {
  return useQuery({
    queryKey: queryKeys.incidents(params),
    queryFn: () => apiClient.listIncidents(params),
  });
}

export function useIncidentDetailQuery(id: string) {
  return useQuery({
    queryKey: queryKeys.incidentDetail(id),
    queryFn: () => apiClient.getIncidentDetail(id),
    enabled: Boolean(id),
  });
}

export function useIncidentTimelineQuery(id: string) {
  return useQuery({
    queryKey: queryKeys.incidentTimeline(id),
    queryFn: () => apiClient.getIncidentTimeline(id),
    enabled: Boolean(id),
  });
}

export function useReinvestigateMutation(id: string) {
  const qc = useQueryClient();
  const addToast = useUiStore((s) => s.addToast);
  return useMutation({
    mutationFn: () => apiClient.reinvestigateIncident(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.incidentDetail(id) });
      void qc.invalidateQueries({ queryKey: ['incidents'] });
      addToast({ title: 'Re-investigation queued', tone: 'info' });
    },
    onError: (err) => {
      addToast({
        title: 'Could not queue re-investigation',
        description: err instanceof Error ? err.message : 'Unexpected error',
        tone: 'error',
      });
    },
  });
}

export function useResolveIncidentMutation(id: string) {
  const qc = useQueryClient();
  const addToast = useUiStore((s) => s.addToast);
  return useMutation({
    mutationFn: (summary: string) => apiClient.resolveIncident(id, summary),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.incidentDetail(id) });
      void qc.invalidateQueries({ queryKey: ['incidents'] });
      void qc.invalidateQueries({ queryKey: queryKeys.overview });
      addToast({ title: 'Incident marked resolved', tone: 'success' });
    },
    onError: (err) => {
      addToast({
        title: 'Failed to resolve incident',
        description: err instanceof Error ? err.message : 'Unexpected error',
        tone: 'error',
      });
    },
  });
}

export function useActionsQuery(params: ListActionsParams = {}) {
  return useQuery({
    queryKey: queryKeys.actions(params),
    queryFn: () => apiClient.listActions(params),
  });
}

export function useDryRunActionMutation() {
  const qc = useQueryClient();
  const addToast = useUiStore((s) => s.addToast);
  return useMutation({
    mutationFn: (input: DryRunActionInput) => apiClient.dryRunAction(input),
    onSuccess: (res, variables) => {
      void qc.invalidateQueries({ queryKey: ['actions'] });
      void qc.invalidateQueries({ queryKey: queryKeys.overview });
      void qc.invalidateQueries({ queryKey: queryKeys.incidentDetail(variables.incidentId) });
      addToast({
        title: `Dry-run queued (${variables.type})`,
        description: res.dryRunResult.summary,
        tone: 'info',
      });
    },
    onError: (err) => {
      addToast({
        title: 'Dry-run failed',
        description: err instanceof Error ? err.message : 'Unexpected error',
        tone: 'error',
      });
    },
  });
}

export function useApproveActionMutation() {
  const qc = useQueryClient();
  const addToast = useUiStore((s) => s.addToast);
  return useMutation({
    mutationFn: (input: string | ({ id: string } & ApproveActionPayload)) =>
      typeof input === 'string'
        ? apiClient.approveAction(input)
        : apiClient.approveAction(input.id, {
            totpCode: input.totpCode,
            actionHash: input.actionHash,
          }),
    onSuccess: (action) => {
      void qc.invalidateQueries({ queryKey: ['actions'] });
      void qc.invalidateQueries({ queryKey: queryKeys.overview });
      void qc.invalidateQueries({ queryKey: queryKeys.incidentDetail(action.incidentId) });
      addToast({
        title: `Action ${action.type} approved`,
        description: 'Forwarded to isolated allow-listed executor service.',
        tone: 'success',
      });
    },
    onError: (err) => {
      addToast({
        title: 'Approval failed',
        description: err instanceof Error ? err.message : 'Unexpected error',
        tone: 'error',
      });
    },
  });
}

export function useRejectActionMutation() {
  const qc = useQueryClient();
  const addToast = useUiStore((s) => s.addToast);
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      apiClient.rejectAction(id, reason),
    onSuccess: (action) => {
      void qc.invalidateQueries({ queryKey: ['actions'] });
      void qc.invalidateQueries({ queryKey: queryKeys.overview });
      void qc.invalidateQueries({ queryKey: queryKeys.incidentDetail(action.incidentId) });
      addToast({ title: `Action ${action.type} rejected`, tone: 'warning' });
    },
    onError: (err) => {
      addToast({
        title: 'Rejection failed',
        description: err instanceof Error ? err.message : 'Unexpected error',
        tone: 'error',
      });
    },
  });
}

export function useKillSwitchQuery() {
  return useQuery({
    queryKey: queryKeys.killSwitch,
    queryFn: () => apiClient.getKillSwitchState(),
  });
}

export function useToggleKillSwitchMutation() {
  const qc = useQueryClient();
  const setKillSwitch = useUiStore((s) => s.setKillSwitch);
  const addToast = useUiStore((s) => s.addToast);
  return useMutation({
    mutationFn: ({ enabled, reason }: { enabled: boolean; reason: string }) =>
      apiClient.toggleKillSwitch(enabled, reason),
    onSuccess: (state) => {
      setKillSwitch(state.enabled, state.reason);
      void qc.invalidateQueries({ queryKey: queryKeys.killSwitch });
      void qc.invalidateQueries({ queryKey: queryKeys.overview });
      void qc.invalidateQueries({ queryKey: queryKeys.auditLogs });
      addToast({
        title: state.enabled ? 'Kill switch engaged' : 'Kill switch released',
        description: state.enabled
          ? 'All automated remediation executions are halted.'
          : 'Remediation approvals may resume.',
        tone: state.enabled ? 'error' : 'success',
      });
    },
    onError: (err) => {
      addToast({
        title: 'Failed to update kill switch',
        description: err instanceof Error ? err.message : 'Unexpected error',
        tone: 'error',
      });
    },
  });
}

export function usePostmortemsQuery() {
  return useQuery({
    queryKey: queryKeys.postmortems,
    queryFn: () => apiClient.listPostmortems(),
  });
}

export function useUpdatePostmortemMutation() {
  const qc = useQueryClient();
  const addToast = useUiStore((s) => s.addToast);
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Partial<Postmortem> }) =>
      apiClient.updatePostmortem(id, patch),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.postmortems });
      addToast({ title: 'Postmortem saved', tone: 'success' });
    },
    onError: (err) => {
      addToast({
        title: 'Failed to save postmortem',
        description: err instanceof Error ? err.message : 'Unexpected error',
        tone: 'error',
      });
    },
  });
}

export function useKnowledgeQuery() {
  return useQuery({
    queryKey: queryKeys.knowledge,
    queryFn: () => apiClient.listKnowledge(),
  });
}

export function useKnowledgeSearchMutation() {
  return useMutation({
    mutationFn: ({ query, service }: { query: string; service?: string }) =>
      apiClient.searchKnowledge(query, service),
  });
}

export function useEvalRunsQuery() {
  return useQuery({
    queryKey: queryKeys.evalRuns,
    queryFn: () => apiClient.listEvalRuns(),
    refetchInterval: (query) => {
      const items = query.state.data?.items ?? [];
      return items.some((r) => r.status === 'queued' || r.status === 'running') ? 3_000 : false;
    },
  });
}

export function useTriggerEvalRunMutation() {
  const qc = useQueryClient();
  const addToast = useUiStore((s) => s.addToast);
  return useMutation({
    mutationFn: (input: {
      label: string;
      provider?: EvalRun['config']['provider'];
      mode: 'multi_agent' | 'single_agent';
      ragEnabled: boolean;
    }) => apiClient.triggerEvalRun(input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.evalRuns });
      addToast({ title: 'Evaluation run queued', tone: 'info' });
    },
    onError: (err) => {
      addToast({
        title: 'Failed to queue evaluation run',
        description: err instanceof Error ? err.message : 'Unexpected error',
        tone: 'error',
      });
    },
  });
}

export function useUsersQuery(enabled = true) {
  return useQuery({
    queryKey: queryKeys.users,
    queryFn: () => apiClient.listUsers(),
    enabled,
  });
}

export function useUpdateUserRoleMutation() {
  const qc = useQueryClient();
  const addToast = useUiStore((s) => s.addToast);
  return useMutation({
    mutationFn: ({ userId, role }: { userId: string; role: Role }) =>
      apiClient.updateUserRole(userId, role),
    onSuccess: (user) => {
      void qc.invalidateQueries({ queryKey: queryKeys.users });
      void qc.invalidateQueries({ queryKey: queryKeys.auditLogs });
      addToast({ title: `Updated ${user.email} to ${user.role}`, tone: 'success' });
    },
    onError: (err) => {
      addToast({
        title: 'Failed to update role',
        description: err instanceof Error ? err.message : 'Unexpected error',
        tone: 'error',
      });
    },
  });
}

export function useApiKeysQuery(enabled = true) {
  return useQuery({
    queryKey: queryKeys.apiKeys,
    queryFn: () => apiClient.listApiKeys(),
    enabled,
  });
}

export function useCreateApiKeyMutation() {
  const qc = useQueryClient();
  const addToast = useUiStore((s) => s.addToast);
  return useMutation({
    mutationFn: ({ name, scopes }: { name: string; scopes: ApiKey['scopes'] }) =>
      apiClient.createApiKey(name, scopes),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.apiKeys });
      addToast({ title: 'API key created — copy it now', tone: 'warning' });
    },
    onError: (err) => {
      addToast({
        title: 'Failed to create API key',
        description: err instanceof Error ? err.message : 'Unexpected error',
        tone: 'error',
      });
    },
  });
}

export function useRevokeApiKeyMutation() {
  const qc = useQueryClient();
  const addToast = useUiStore((s) => s.addToast);
  return useMutation({
    mutationFn: (id: string) => apiClient.revokeApiKey(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.apiKeys });
      void qc.invalidateQueries({ queryKey: queryKeys.auditLogs });
      addToast({ title: 'API key revoked', tone: 'info' });
    },
    onError: (err) => {
      addToast({
        title: 'Failed to revoke API key',
        description: err instanceof Error ? err.message : 'Unexpected error',
        tone: 'error',
      });
    },
  });
}

export function useAuditLogsQuery(enabled = true) {
  return useQuery({
    queryKey: queryKeys.auditLogs,
    queryFn: () => apiClient.listAuditLogs(),
    enabled,
  });
}

export function useTrustedDevicesQuery() {
  return useQuery({
    queryKey: queryKeys.trustedDevices,
    queryFn: () => apiClient.listTrustedDevices(),
  });
}

export function useRevokeTrustedDeviceMutation() {
  const qc = useQueryClient();
  const addToast = useUiStore((s) => s.addToast);
  return useMutation({
    mutationFn: (id: string) => apiClient.revokeTrustedDevice(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.trustedDevices });
      addToast({ title: 'Trusted device revoked', tone: 'info' });
    },
    onError: (err) => {
      addToast({
        title: 'Failed to revoke trusted device',
        description: err instanceof Error ? err.message : 'Unexpected error',
        tone: 'error',
      });
    },
  });
}

export function useOrganizationQuery(enabled = true) {
  return useQuery({
    queryKey: queryKeys.organization,
    queryFn: () => apiClient.getOrganization(),
    enabled,
    retry: false,
    staleTime: 60_000,
  });
}

export function useUpdateOrganizationMutation() {
  const qc = useQueryClient();
  const setOrganization = useAuthStore((s) => s.setOrganization);
  const addToast = useUiStore((s) => s.addToast);
  return useMutation({
    mutationFn: (patch: UpdateOrganizationPayload) => apiClient.updateOrganization(patch),
    onSuccess: (org) => {
      setOrganization(org);
      void qc.invalidateQueries({ queryKey: queryKeys.organization });
      void qc.invalidateQueries({ queryKey: queryKeys.auditLogs });
      addToast({
        title: 'Organization settings saved',
        description: org.allowCloudLlm
          ? 'Cloud LLM opt-in is enabled for redacted prompts.'
          : 'Local Ollama privacy default is active.',
        tone: 'success',
      });
    },
    onError: (err) => {
      addToast({
        title: 'Failed to update organization settings',
        description: err instanceof Error ? err.message : 'Unexpected error',
        tone: 'error',
      });
    },
  });
}

export function useSetupTotpMutation() {
  const addToast = useUiStore((s) => s.addToast);
  return useMutation({
    mutationFn: () => apiClient.setupTotp(),
    onError: (err) => {
      addToast({
        title: 'Failed to start TOTP setup',
        description: err instanceof Error ? err.message : 'Unexpected error',
        tone: 'error',
      });
    },
  });
}

export function useCancelTotpMutation() {
  return useMutation({
    mutationFn: () => apiClient.cancelTotp(),
  });
}

export function useConfirmTotpMutation() {
  const setTotpEnabled = useAuthStore((s) => s.setTotpEnabled);
  const addToast = useUiStore((s) => s.addToast);
  return useMutation({
    mutationFn: (code: string) => apiClient.confirmTotp(code),
    onSuccess: () => {
      setTotpEnabled(true);
      addToast({
        title: 'Authenticator TOTP enabled',
        description: 'Save your 10 one-time recovery codes immediately.',
        tone: 'success',
      });
    },
    onError: (err) => {
      addToast({
        title: 'TOTP confirmation failed',
        description: err instanceof Error ? err.message : 'Invalid code',
        tone: 'error',
      });
    },
  });
}

export function useVerifyAuditChainMutation() {
  const addToast = useUiStore((s) => s.addToast);
  return useMutation({
    mutationFn: () => apiClient.verifyAuditChain(),
    onSuccess: (res) => {
      addToast({
        title: res.valid ? 'Audit hash chain verified' : 'Audit hash chain integrity violation',
        description: res.valid
          ? `Checked ${res.checkedCount} chained records.`
          : res.reason ?? `Tampered entry near ${res.brokenAtId ?? 'unknown'}.`,
        tone: res.valid ? 'success' : 'error',
      });
    },
    onError: (err) => {
      addToast({
        title: 'Audit verification failed',
        description: err instanceof Error ? err.message : 'Unexpected error',
        tone: 'error',
      });
    },
  });
}

export function useModelHealthQuery(enabled = true) {
  return useQuery({
    queryKey: queryKeys.modelHealth,
    queryFn: () => apiClient.getModelHealth(),
    enabled,
    staleTime: 15_000,
  });
}

export function useTestModelMutation() {
  const qc = useQueryClient();
  const addToast = useUiStore((s) => s.addToast);
  return useMutation({
    mutationFn: (input: ModelTestRequest) => apiClient.testModel(input),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: queryKeys.modelHealth });
      void qc.invalidateQueries({ queryKey: queryKeys.auditLogs });
      addToast({
        title: res.probe.verified
          ? `Probe passed for ${res.provider}/${res.model}`
          : `Probe failed for ${res.provider}/${res.model}`,
        description: res.probe.verified
          ? `All 3 safety gates (JSON, Cite, Injection) verified in ${res.probe.latencyMs}ms.`
          : res.probe.error ?? `One or more safety gates failed (${res.probe.latencyMs}ms).`,
        tone: res.probe.verified ? 'success' : 'warning',
      });
    },
    onError: (err) => {
      addToast({
        title: 'Model probe failed',
        description: err instanceof Error ? err.message : 'Unexpected error',
        tone: 'error',
      });
    },
  });
}

export function useOverrideModelMutation() {
  const qc = useQueryClient();
  const addToast = useUiStore((s) => s.addToast);
  return useMutation({
    mutationFn: (input: ModelOverrideRequest) => apiClient.overrideModel(input),
    onSuccess: (_res, variables) => {
      void qc.invalidateQueries({ queryKey: queryKeys.modelHealth });
      void qc.invalidateQueries({ queryKey: queryKeys.auditLogs });
      addToast({
        title:
          variables.provider && variables.model
            ? `Override saved for ${variables.role}`
            : `Override cleared for ${variables.role}`,
        description:
          variables.provider && variables.model
            ? `Pinned ${variables.role} to ${variables.provider}/${variables.model}.`
            : `Restored automatic failover chain for ${variables.role}.`,
        tone: 'success',
      });
    },
    onError: (err) => {
      addToast({
        title: 'Failed to update model override',
        description: err instanceof Error ? err.message : 'Unexpected error',
        tone: 'error',
      });
    },
  });
}

export function useSyncModelCatalogMutation() {
  const qc = useQueryClient();
  const addToast = useUiStore((s) => s.addToast);
  return useMutation({
    mutationFn: () => apiClient.syncModelCatalog(),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.modelHealth });
      void qc.invalidateQueries({ queryKey: queryKeys.auditLogs });
      addToast({
        title: 'Live model catalogs synced',
        description: 'Provider catalogs refreshed and checked for retired models.',
        tone: 'success',
      });
    },
    onError: (err) => {
      addToast({
        title: 'Catalog sync failed',
        description: err instanceof Error ? err.message : 'Unexpected error',
        tone: 'error',
      });
    },
  });
}

export function useIncidentFeedbackQuery(incidentId: string) {
  return useQuery({
    queryKey: queryKeys.incidentFeedback(incidentId),
    queryFn: () => apiClient.listIncidentFeedback(incidentId),
    enabled: Boolean(incidentId),
  });
}

export function useSubmitIncidentFeedbackMutation(incidentId: string) {
  const qc = useQueryClient();
  const addToast = useUiStore((s) => s.addToast);
  return useMutation({
    mutationFn: (input: SubmitRootCauseFeedbackRequest) =>
      apiClient.submitIncidentFeedback(incidentId, input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.incidentFeedback(incidentId) });
      void qc.invalidateQueries({ queryKey: queryKeys.auditLogs });
      addToast({
        title: 'Root-cause feedback recorded',
        description: 'Awaiting human confirmation before adding to the knowledge base.',
        tone: 'info',
      });
    },
    onError: (err) => {
      addToast({
        title: 'Failed to submit feedback',
        description: err instanceof Error ? err.message : 'Unexpected error',
        tone: 'error',
      });
    },
  });
}

export function useConfirmFeedbackKnowledgeMutation(incidentId: string) {
  const qc = useQueryClient();
  const addToast = useUiStore((s) => s.addToast);
  return useMutation({
    mutationFn: (feedbackId: string) =>
      apiClient.confirmFeedbackKnowledge(incidentId, feedbackId),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: queryKeys.incidentFeedback(incidentId) });
      void qc.invalidateQueries({ queryKey: queryKeys.knowledge });
      void qc.invalidateQueries({ queryKey: queryKeys.auditLogs });
      addToast({
        title: 'Confirmed & added to Knowledge Base',
        description: `Indexed as ${res.knowledgeDocId} (${res.chunkCount} chunk${res.chunkCount === 1 ? '' : 's'}).`,
        tone: 'success',
      });
    },
    onError: (err) => {
      addToast({
        title: 'Knowledge confirmation failed',
        description: err instanceof Error ? err.message : 'Unexpected error',
        tone: 'error',
      });
    },
  });
}
