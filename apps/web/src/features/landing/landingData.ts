export const GITHUB_REPO_URL =
  'https://github.com/shubhranshumohanty2005-art/Autonomous-Incident-Response-Root-Cause-Analysis-Agent-for-Cloud-Systems-';

export interface NavLinkItem {
  label: string;
  href: string;
}

export const NAV_LINKS: readonly NavLinkItem[] = [
  { label: 'How it works', href: '#how-it-works' },
  { label: 'Safety', href: '#safety' },
  { label: 'Architecture', href: '#architecture' },
  { label: 'Results', href: '#results' },
];

export interface ProblemItem {
  id: string;
  code: string;
  title: string;
  description: string;
  impact: string;
}

export const PROBLEMS: readonly ProblemItem[] = [
  {
    id: 'alert-fatigue',
    code: 'P-01',
    title: 'Alert fatigue hides the root trigger',
    description:
      'A single timeout or bad deploy cascades across downstream tiers, firing dozens of noisy symptoms at once.',
    impact: 'On-call engineers spend critical minutes triaging duplicates instead of isolating the first anomaly.',
  },
  {
    id: 'fragmented-telemetry',
    code: 'P-02',
    title: 'Fragmented logs, metrics, and traces',
    description:
      'Signals live in separate backends alongside git history and runbooks, forcing manual correlation under pressure.',
    impact: 'Context switching slows root-cause verification and increases the chance of pinning the wrong service.',
  },
  {
    id: 'blind-automation',
    code: 'P-03',
    title: 'Risky blind auto-remediation',
    description:
      'Letting an unguarded agent run shell commands or restarts directly against production amplifies blast radius.',
    impact: 'A hallucinated fix during an active outage can turn a degraded service into a prolonged incident.',
  },
  {
    id: 'secret-leakage',
    code: 'P-04',
    title: 'Secret and PII leakage in prompts',
    description:
      'Raw logs and stack traces routinely carry bearer tokens, API keys, emails, and internal payloads.',
    impact: 'Forwarding unredacted telemetry to external LLM providers exposes credentials and violates data boundaries.',
  },
];

export interface PipelineStep {
  step: string;
  id: 'detect' | 'investigate' | 'approve' | 'recover' | 'postmortem';
  title: string;
  subtitle: string;
  detail: string;
  guardrail: string;
}

export const PIPELINE_STEPS: readonly PipelineStep[] = [
  {
    step: '01',
    id: 'detect',
    title: 'Detect',
    subtitle: 'Correlate alerts & anomalies',
    detail:
      'Ingest OpenTelemetry signals and alert payloads scoped to an organization, grouping related failures into a single incident.',
    guardrail: 'Tenant-scoped orgId ingestion',
  },
  {
    step: '02',
    id: 'investigate',
    title: 'Investigate',
    subtitle: 'Parallel LangGraph agents',
    detail:
      'Dispatch logs, metrics, traces, recent deploys, and hybrid runbook retrieval concurrently, then rank hypotheses with a critic.',
    guardrail: 'Redacted prompts + cited excerpts',
  },
  {
    step: '03',
    id: 'approve',
    title: 'Approve',
    subtitle: 'Human gate with TOTP',
    detail:
      'Bind every proposed remediation to a SHA-256 actionHash expiring in 5 minutes and require RFC 6238 TOTP for high-risk actions.',
    guardrail: 'Four-eyes separation of duties',
  },
  {
    step: '04',
    id: 'recover',
    title: 'Recover',
    subtitle: 'Isolated executor runtime',
    detail:
      'Execute only allowlisted remediation actions inside the separate apps/executor service, respecting the per-org kill switch.',
    guardrail: 'Dry-run & rollback metadata',
  },
  {
    step: '05',
    id: 'postmortem',
    title: 'Postmortem',
    subtitle: 'Draft until reviewed',
    detail:
      'Generate structured timelines, root-cause summaries, and follow-up actions from verified evidence for human review.',
    guardrail: 'Draft-until-approved publishing',
  },
];

export interface FeatureItem {
  id: string;
  title: string;
  tag: string;
  description: string;
}

export const FEATURES: readonly FeatureItem[] = [
  {
    id: 'parallel-langgraph',
    title: 'Parallel LangGraph Agents',
    tag: 'AI Orchestration',
    description:
      'Planner coordinates dedicated logs, metrics, traces, code-change, and knowledge lanes before synthesizer and critic stages verify evidence.',
  },
  {
    id: 'weighted-rca',
    title: 'Weighted Transparent RCA Scoring',
    tag: 'Explainability',
    description:
      'Every hypothesis exposes its contributing signal weights, confidence breakdown, and rejected alternatives rather than an opaque verdict.',
  },
  {
    id: 'qdrant-rag',
    title: 'Multi-Tenant Qdrant Hybrid RAG',
    tag: 'Grounded Memory',
    description:
      'Dense and lexical runbook retrieval strictly filtered by orgId, returning real chunk IDs and source citations attached to each finding.',
  },
  {
    id: 'isolated-executor',
    title: 'Isolated apps/executor Service',
    tag: 'Blast Radius',
    description:
      'Runtime remediation privileges live outside the API and AI worker processes, accepting only signed, allowlisted, hash-verified jobs.',
  },
  {
    id: 'draft-postmortems',
    title: 'Draft-Until-Approved Postmortems',
    tag: 'Workflow',
    description:
      'Incident timelines and action items stay in draft state until an operator explicitly reviews, edits, and approves final publication.',
  },
  {
    id: 'readonly-chat',
    title: 'Read-Only Streaming Chat',
    tag: 'Operator Assist',
    description:
      'Ask follow-up questions over incident telemetry and runbooks with token streaming and zero capability to trigger mutations directly.',
  },
];

export interface SafetyControl {
  id: string;
  code: string;
  title: string;
  description: string;
  guarantee: string;
}

export const SAFETY_CONTROLS: readonly SafetyControl[] = [
  {
    id: 'tenant-isolation',
    code: 'SEC-01',
    title: 'Multi-tenant orgId isolation',
    description:
      'API queries, BullMQ jobs, Qdrant vector filters, and WebSocket rooms are scoped to the authenticated organization identifier.',
    guarantee: 'No cross-tenant retrieval or updates',
  },
  {
    id: 'totp-action-hash',
    code: 'SEC-02',
    title: 'RFC 6238 TOTP + 5m actionHash + four-eyes',
    description:
      'High-risk approvals require a fresh 6-digit authenticator code bound to a SHA-256 actionHash that expires after 5 minutes, with separation of duties between requester and approver.',
    guarantee: 'Tamper-evident approval binding',
  },
  {
    id: 'kill-switch',
    code: 'SEC-03',
    title: 'Per-org kill switch',
    description:
      'Operators can immediately halt automated and queued remediation execution for an organization while preserving read-only investigation.',
    guarantee: 'Immediate execution circuit breaker',
  },
  {
    id: 'redaction',
    code: 'SEC-04',
    title: 'TS/Python-parity secret & PII redaction',
    description:
      'Shared redaction rules strip API keys, tokens, credentials, and PII across both TypeScript API pipelines and Python AI services before LLM calls.',
    guarantee: 'Consistent pre-model scrubbing',
  },
  {
    id: 'prompt-injection',
    code: 'SEC-05',
    title: 'Prompt-injection framing',
    description:
      'Untrusted logs, alerts, and retrieved chunks are strictly delimited as inert evidence data so embedded instructions cannot steer agent actions.',
    guarantee: 'Data/instruction separation',
  },
  {
    id: 'audit-log',
    code: 'SEC-06',
    title: 'SHA-256 hash-chained append-only audit log',
    description:
      'Security-relevant mutations link sequentially via SHA-256 digests so any retroactive edit or deletion breaks chain verification.',
    guarantee: 'Verifiable audit integrity',
  },
  {
    id: 'csp-markdown',
    code: 'SEC-07',
    title: 'Strict CSP + SafeMarkdown + zero eval/ mount',
    description:
      'Tight Content-Security-Policy blocks inline scripts, model output renders through SafeMarkdown escaping, and runtime services never mount eval/ datasets.',
    guarantee: 'Hardened browser & runtime boundary',
  },
];

export interface ScreenshotItem {
  id: 'incident-detail' | 'approvals-totp' | 'topology' | 'settings-totp';
  title: string;
  label: string;
  caption: string;
  altDark: string;
  altLight?: string;
  darkSrc: string;
  lightSrc?: string;
  fixtureNote: string;
}

export const SCREENSHOT_ITEMS: readonly ScreenshotItem[] = [
  {
    id: 'incident-detail',
    title: 'Incident Detail & Parallel Investigation Lanes',
    label: 'Incident Detail',
    caption:
      'Eight parallel LangGraph lanes (Planner, Logs, Metrics, Traces, Code Change, Knowledge, Synthesizer, Critic) with token usage, latency, ranked hypotheses, and critic verdicts.',
    altDark:
      'OpsPilot Incident Detail screen in dark theme showing parallel investigation lanes, ranked hypotheses, and score breakdown on mock fixture data.',
    altLight:
      'OpsPilot Incident Detail screen in light theme showing parallel investigation lanes, ranked hypotheses, and score breakdown on mock fixture data.',
    darkSrc: '/screenshots/incident-detail-dark.png',
    lightSrc: '/screenshots/incident-detail-light.png',
    fixtureNote: 'Captured in [MOCK] Fixtures mode',
  },
  {
    id: 'approvals-totp',
    title: 'Action-Bound Approval Modal (TOTP + actionHash)',
    label: 'Approvals (TOTP)',
    caption:
      'Confirming a high-risk action displays the exact parameter payload, rollback plan, bound SHA-256 actionHash, and a fresh 6-digit RFC 6238 TOTP prompt.',
    altDark:
      'OpsPilot Approvals modal in dark theme displaying a bound SHA-256 actionHash, payload diff, rollback plan, and 6-digit TOTP input field.',
    altLight:
      'OpsPilot Approvals modal in light theme displaying a bound SHA-256 actionHash, payload diff, rollback plan, and 6-digit TOTP input field.',
    darkSrc: '/screenshots/approvals-totp-dark.png',
    lightSrc: '/screenshots/approvals-totp-light.png',
    fixtureNote: 'Captured in [MOCK] Fixtures mode',
  },
  {
    id: 'topology',
    title: 'Service Topology & Blast-Radius Graph',
    label: 'Topology',
    caption:
      'Dependency call graph flagging the suspected root service alongside downstream blast radius, error rates, p95 latency, and request throughput.',
    altDark:
      'OpsPilot Service Topology graph in dark theme highlighting gateway blast radius and checkout as the suspected root cause with error rate and latency metrics.',
    darkSrc: '/screenshots/topology-dark.png',
    fixtureNote: 'Dark theme capture · [MOCK] Fixtures mode',
  },
  {
    id: 'settings-totp',
    title: 'RFC 6238 Authenticator (TOTP) Enrollment',
    label: 'TOTP Settings',
    caption:
      'One-time secret display with copyable otpauth:// URI and Base32 key, backed by AES-256-GCM encryption at rest and 6-digit verification before activation.',
    altDark:
      'OpsPilot Settings page in dark theme showing one-time RFC 6238 TOTP authenticator provisioning URI, manual Base32 key, and confirmation code input.',
    darkSrc: '/screenshots/settings-totp-dark.png',
    fixtureNote: 'Dark theme capture · [MOCK] Fixtures mode',
  },
];

export interface EvalMetricRow {
  baseline: string;
  top1: number;
  note?: string;
}

export const TEST_SPLIT_RESULTS: readonly EvalMetricRow[] = [
  { baseline: 'blame_latest_deploy', top1: 27.8 },
  { baseline: 'largest_anomaly', top1: 11.1 },
  { baseline: 'weighted_heuristic', top1: 100.0, note: 'Synthetic fixture alignment (non-LLM)' },
];

export const UNSEEN_V2_RESULTS: readonly EvalMetricRow[] = [
  { baseline: 'blame_latest_deploy', top1: 25.0, note: 'Non-LLM baseline · FA 50.0% (1/2) · WrAct 58.3%' },
  { baseline: 'largest_anomaly', top1: 75.0, note: 'Non-LLM baseline · FA 50.0% (1/2) · WrAct 75.0%' },
  { baseline: 'weighted_heuristic', top1: 100.0, note: 'Non-LLM baseline · FA 50.0% (1/2) · WrAct 16.7%' },
  { baseline: 'ai:multi_agent:groq:rag-on', top1: 100.0, note: 'Live LLM (commit a053e8f, offline embeddings) · 43,323 tokens · 31 fallback steps (3 errors)' },
];

export const UNSEEN_V2_BREAKDOWN = [
  { label: 'Top-1 (LLM & Heuristic)', value: '100.0%', hint: 'Both live LLM and weighted_heuristic scored 100.0% on 8 fault scenarios' },
  { label: 'False Alarms', value: '1 / 2 (50%)', hint: 'Quiet control passed; noisy normal + benign deploy triggered inconclusive' },
  { label: 'Wrong Action (LLM)', value: '8.3%', hint: '1 / 12 scenarios vs 16.7% weighted_heuristic baseline' },
  { label: 'Errors / Fallbacks', value: '3 / 31', hint: '12 local RAG, 9 tool-only, 7 deterministic scorer/critic, 3 errors' },
] as const;

export const HARD_HOLDOUT_RESULTS: readonly EvalMetricRow[] = [
  { baseline: 'blame_latest_deploy', top1: 50.0 },
  { baseline: 'largest_anomaly', top1: 83.3 },
  { baseline: 'weighted_heuristic', top1: 83.3 },
];

export const HARD_HOLDOUT_BREAKDOWN = [
  { label: 'Top-1', value: '83.3%', hint: 'Root cause ranked first' },
  { label: 'FA (False Alarm)', value: '100.0%', hint: 'False-alarm metric (reported verbatim)' },
  { label: 'Inc (Incomplete)', value: '0.0%', hint: 'Incomplete incident outputs' },
  { label: 'WrAct (Wrong Action)', value: '62.5%', hint: 'Incorrect action rate — why human gate matters' },
] as const;

export interface TechStackGroup {
  category: string;
  items: readonly string[];
}

export const TECH_STACK_GROUPS: readonly TechStackGroup[] = [
  {
    category: 'Web',
    items: ['React 19', 'TypeScript', 'Vite 6', 'Tailwind CSS v4', 'Framer Motion', 'Zustand', 'TanStack Query'],
  },
  {
    category: 'API & Executor',
    items: ['Node.js / Express 5', 'BullMQ', 'Socket.IO', 'RFC 6238 TOTP', 'SHA-256 Audit Chain', 'Isolated apps/executor'],
  },
  {
    category: 'AI / ML / RAG',
    items: ['Python / FastAPI', 'LangGraph', 'Qdrant Hybrid RAG', 'all-MiniLM-L6-v2 (Docker)', 'Groq / NVIDIA NIM', 'TS/Python Redaction'],
  },
  {
    category: 'Data & Observability',
    items: ['MongoDB', 'Redis (noeviction)', 'OpenTelemetry Collector', 'Prometheus', 'Grafana Loki', 'Grafana Tempo'],
  },
];

export interface RunCommand {
  id: string;
  command: string;
  label: string;
  description: string;
}

export const RUN_COMMANDS: readonly RunCommand[] = [
  {
    id: 'default',
    command: 'run.bat',
    label: 'Core stack',
    description: 'Start OpsPilot locally using default configuration.',
  },
  {
    id: 'demo',
    command: 'run.bat demo',
    label: 'Demo environment',
    description: 'Launch with synthetic demo services and fixture telemetry.',
  },
  {
    id: 'full',
    command: 'run.bat full',
    label: 'Full stack',
    description: 'Bring up API, AI worker, executor, web UI, and observability backends.',
  },
  {
    id: 'stop',
    command: 'run.bat stop',
    label: 'Clean shutdown',
    description: 'Stop running local OpsPilot services and containers.',
  },
];
