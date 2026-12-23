import type {
  Action,
  AgentStep,
  ApiKey,
  AuditLog,
  Deployment,
  EvalRun,
  Evidence,
  Hypothesis,
  Incident,
  KnowledgeDoc,
  Postmortem,
  Service,
  User,
} from '../schemas/entities.js';

/**
 * MOCK CONTRACT FIXTURES ONLY.
 * Strictly for local UI development against the mock server and automated tests.
 * Never import or present these as real production telemetry or evaluation results.
 */
const NOW = '2026-12-23T15:00:00.000Z';
const T_MINUS_12M = '2026-12-23T14:48:00.000Z';
const T_MINUS_10M = '2026-12-23T14:50:00.000Z';
const T_MINUS_9M = '2026-12-23T14:51:00.000Z';
const T_PLUS_15M = '2026-12-23T15:15:00.000Z';

export const MOCK_USER: User = {
  id: 'usr-mock-admin-01',
  orgId: 'org-default',
  firebaseUid: 'fb-uid-mock-admin-01',
  email: 'oncall-demo@opspilot.local',
  name: 'Demo On-Call Admin',
  photo: null,
  role: 'admin',
  emailVerified: true,
  totpEnabled: false,
  lastLoginAt: NOW,
  createdAt: T_MINUS_12M,
  updatedAt: NOW,
};

export const MOCK_SERVICES: Service[] = [
  {
    id: 'svc-gateway',
    name: 'gateway',
    owner: 'platform-edge',
    tier: 'tier-0',
    dependencies: ['catalog', 'checkout'],
    repo: 'opspilot/demo-gateway',
    healthStatus: 'degraded',
    description: 'Public ingress API gateway for demo storefront.',
    createdAt: T_MINUS_12M,
    updatedAt: NOW,
  },
  {
    id: 'svc-catalog',
    name: 'catalog',
    owner: 'merchandising',
    tier: 'tier-1',
    dependencies: [],
    repo: 'opspilot/demo-catalog',
    healthStatus: 'healthy',
    description: 'Product catalog lookup service.',
    createdAt: T_MINUS_12M,
    updatedAt: NOW,
  },
  {
    id: 'svc-checkout',
    name: 'checkout',
    owner: 'orders-core',
    tier: 'tier-0',
    dependencies: ['payment'],
    repo: 'opspilot/demo-checkout',
    healthStatus: 'down',
    description: 'Checkout orchestration service.',
    createdAt: T_MINUS_12M,
    updatedAt: NOW,
  },
  {
    id: 'svc-payment',
    name: 'payment',
    owner: 'payments',
    tier: 'tier-0',
    dependencies: [],
    repo: 'opspilot/demo-payment',
    healthStatus: 'healthy',
    description: 'Simulated payment authorization service.',
    createdAt: T_MINUS_12M,
    updatedAt: NOW,
  },
];

export const MOCK_DEPLOYMENTS: Deployment[] = [
  {
    id: 'dep-checkout-bad',
    service: 'checkout',
    commitSha: '9f8e7d6c5b4a',
    previousSha: '1a2b3c4d5e6f',
    author: 'demo-ci[bot]',
    diffSummary: 'MOCK FIXTURE: lowered HTTP client timeout to 50ms causing payment retries.',
    status: 'succeeded',
    deployedAt: T_MINUS_12M,
    version: 'v1.4.2-mock',
  },
];

export const MOCK_INCIDENTS: Incident[] = [
  {
    id: 'inc-mock-001',
    title: '[MOCK] Checkout 5xx spike following deploy 9f8e7d6',
    severity: 'critical',
    status: 'awaiting_approval',
    services: ['checkout', 'gateway'],
    startedAt: T_MINUS_10M,
    detectedAt: T_MINUS_9M,
    resolvedAt: null,
    rootCause: 'Mock fixture: checkout timeout regression in deploy 9f8e7d6c5b4a.',
    confidence: 0.86,
    alertCount: 14,
    summary: 'MOCK CONTRACT FIXTURE — not real telemetry.',
    inconclusive: false,
    createdAt: T_MINUS_9M,
    updatedAt: NOW,
  },
];

export const MOCK_EVIDENCE: Evidence[] = [
  {
    id: 'ev-mock-log-01',
    incidentId: 'inc-mock-001',
    type: 'log',
    query: '{service="checkout"} |= "timeout"',
    excerpt: 'MOCK: upstream payment request timed out after 50ms (template_id=T12, count=142).',
    timeRange: { start: T_MINUS_12M, end: NOW },
    sourceRef: 'loki://mock/checkout/T12',
    service: 'checkout',
    untrusted: true,
    createdAt: T_MINUS_9M,
  },
  {
    id: 'ev-mock-dep-01',
    incidentId: 'inc-mock-001',
    type: 'deploy',
    query: 'deployments?service=checkout',
    excerpt: 'MOCK: commit 9f8e7d6c5b4a deployed 2m prior to first 5xx alert.',
    timeRange: { start: T_MINUS_12M, end: NOW },
    sourceRef: 'git://demo/checkout@9f8e7d6c5b4a',
    service: 'checkout',
    untrusted: true,
    createdAt: T_MINUS_9M,
  },
  {
    id: 'ev-mock-kb-01',
    incidentId: 'inc-mock-001',
    type: 'runbook',
    query: 'checkout upstream timeout rollback',
    excerpt: 'MOCK RUNBOOK: rollback checkout when 5xx spikes within 10m of a deployment.',
    timeRange: { start: T_MINUS_12M, end: NOW },
    sourceRef: 'knowledge/runbooks/checkout-timeouts.md#rollback',
    chunkId: 'chunk-mock-checkout-01',
    service: 'checkout',
    untrusted: true,
    createdAt: T_MINUS_9M,
  },
];

export const MOCK_HYPOTHESES: Hypothesis[] = [
  {
    id: 'hyp-mock-01',
    incidentId: 'inc-mock-001',
    culprit: 'checkout deploy 9f8e7d6c5b4a',
    summary: 'Timeout misconfiguration introduced right before checkout 5xx surge.',
    score: 0.86,
    rank: 1,
    scoreBreakdown: {
      anomalyStrength: 0.92,
      onsetOrder: 0.95,
      graphPosition: 0.8,
      deployProximity: 0.96,
      logNovelty: 0.78,
      similarIncident: 0.65,
    },
    evidenceIds: ['ev-mock-log-01', 'ev-mock-dep-01', 'ev-mock-kb-01'],
    counterEvidenceIds: [],
    criticStatus: 'supported',
    criticNote: 'All claims linked to verified evidence IDs.',
    createdAt: NOW,
  },
];

export const MOCK_AGENT_STEPS: AgentStep[] = [
  {
    id: 'step-mock-01',
    incidentId: 'inc-mock-001',
    agent: 'planner',
    provider: 'recorded',
    model: 'mock-contract-stub',
    tool: null,
    outputSummary: 'MOCK: Dispatching logs, metrics, traces, code_change, knowledge in parallel.',
    tokens: 180,
    latencyMs: 240,
    status: 'succeeded',
    stepIndex: 0,
    startedAt: T_MINUS_9M,
    finishedAt: T_MINUS_9M,
  },
  {
    id: 'step-mock-02',
    incidentId: 'inc-mock-001',
    agent: 'logs',
    provider: 'recorded',
    model: 'mock-contract-stub',
    tool: 'loki.query_range',
    outputSummary: 'MOCK: Detected spiking template T12 (upstream timeout).',
    tokens: 320,
    latencyMs: 520,
    status: 'succeeded',
    stepIndex: 1,
    startedAt: T_MINUS_9M,
    finishedAt: NOW,
  },
];

export const MOCK_ACTIONS: Action[] = [
  {
    id: 'act-mock-01',
    orgId: 'org-default',
    incidentId: 'inc-mock-001',
    type: 'rollback',
    params: {
      service: 'checkout',
      targetSha: '1a2b3c4d5e6f',
      currentSha: '9f8e7d6c5b4a',
    },
    risk: 'medium',
    currentVersion: '9f8e7d6c5b4a',
    targetVersion: '1a2b3c4d5e6f',
    actionHash: null,
    idempotencyKey: 'idem-mock-act-01',
    dryRunResult: {
      summary: 'MOCK: Would roll back checkout from 9f8e7d6c5b4a to 1a2b3c4d5e6f.',
      expectedEffect: 'Restores 2000ms payment client timeout and clears 5xx burst.',
      affectedServices: ['checkout', 'gateway'],
      warnings: ['Mock dry-run preview only.'],
      reversible: true,
      simulatedAt: NOW,
    },
    status: 'pending',
    requestedBy: 'opspilot-synthesizer',
    approvedBy: null,
    rejectionReason: null,
    expiresAt: T_PLUS_15M,
    executedAt: null,
    verifiedAt: null,
    verificationSummary: null,
    rollbackPlan: 'Re-deploy commit 9f8e7d6c5b4a if recovery metrics regress.',
    evidenceIds: ['ev-mock-dep-01', 'ev-mock-log-01'],
    createdAt: NOW,
    updatedAt: NOW,
  },
];

export const MOCK_POSTMORTEMS: Postmortem[] = [
  {
    id: 'pm-mock-001',
    incidentId: 'inc-mock-001',
    title: '[MOCK] Checkout Timeout Regression Postmortem',
    summary: 'MOCK CONTRACT FIXTURE — placeholder postmortem for UI contract validation.',
    impact: 'Checkout 5xx error rate elevated for ~10m in simulated demo storefront.',
    rootCause: 'Deploy 9f8e7d6c5b4a lowered upstream payment timeout to 50ms.',
    timeline: [
      { timestamp: T_MINUS_12M, event: 'Deploy 9f8e7d6c5b4a completed on checkout.' },
      { timestamp: T_MINUS_10M, event: 'Error rate alerts fired on checkout and gateway.' },
    ],
    evidenceIds: ['ev-mock-log-01', 'ev-mock-dep-01'],
    actionsTaken: ['Proposed rollback to 1a2b3c4d5e6f (pending mock approval).'],
    followUps: [
      {
        id: 'fu-1',
        title: 'Add config validation bounds on HTTP timeout values',
        owner: 'orders-core',
        priority: 'p1',
        status: 'open',
      },
    ],
    lessonsLearned: ['Automated config sanity checks prevent aggressive timeout regressions.'],
    status: 'draft',
    editedBy: null,
    createdAt: NOW,
    updatedAt: NOW,
  },
];

export const MOCK_KNOWLEDGE_DOCS: KnowledgeDoc[] = [
  {
    id: 'kb-mock-01',
    title: 'Checkout Timeout Triage Runbook (Mock)',
    kind: 'runbook',
    sourcePath: 'knowledge/runbooks/checkout-timeouts.md',
    services: ['checkout', 'payment'],
    tags: ['timeout', 'rollback', '5xx'],
    chunkCount: 4,
    checksum: 'sha256-mock-0001',
    indexedAt: NOW,
  },
];

export const MOCK_API_KEYS: ApiKey[] = [
  {
    id: 'key-mock-01',
    name: 'Mock Alertmanager Ingestion',
    prefix: 'opsp_mock_1234',
    scopes: ['ingest:alerts'],
    createdBy: MOCK_USER.id,
    lastUsedAt: NOW,
    expiresAt: null,
    revokedAt: null,
    createdAt: T_MINUS_12M,
  },
];

export const MOCK_AUDIT_LOGS: AuditLog[] = [
  {
    id: 'aud-mock-01',
    orgId: 'org-default',
    actorId: 'opspilot-synthesizer',
    actorRole: 'system',
    eventType: 'action.proposed',
    resourceType: 'action',
    resourceId: 'act-mock-01',
    outcome: 'succeeded',
    prevHash: 'GENESIS',
    metadata: { risk: 'medium', type: 'rollback', mock: true },
    createdAt: NOW,
  },
];

export const MOCK_EVAL_RUNS: EvalRun[] = [
  {
    id: 'eval-mock-01',
    label: '[MOCK] Contract Fixture Run (NOT real benchmark data)',
    config: {
      provider: 'recorded',
      mode: 'multi_agent',
      ragEnabled: true,
      scenarioCount: 1,
    },
    metrics: {
      top1Accuracy: 0,
      top3Accuracy: 0,
      medianDiagnosisMs: 0,
      alertNoiseReduction: 0,
      citationValidity: 0,
      totalTokens: 0,
      avgLatencyMs: 0,
    },
    status: 'queued',
    results: [],
    startedAt: NOW,
    finishedAt: null,
  },
];
