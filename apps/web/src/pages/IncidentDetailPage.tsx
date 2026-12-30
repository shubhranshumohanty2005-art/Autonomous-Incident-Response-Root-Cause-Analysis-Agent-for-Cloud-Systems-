import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookCheck,
  Bot,
  CheckCircle2,
  Clock,
  Copy,
  Cpu,
  FileText,
  Fingerprint,
  GitCompare,
  KeyRound,
  MessageSquarePlus,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  XCircle,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { Action, AgentName } from '@opspilot/shared';
import type { FeedbackVerdict } from '@/api/types';
import {
  useApproveActionMutation,
  useConfirmFeedbackKnowledgeMutation,
  useIncidentDetailQuery,
  useIncidentFeedbackQuery,
  useIncidentTimelineQuery,
  useReinvestigateMutation,
  useRejectActionMutation,
  useResolveIncidentMutation,
  useServicesQuery,
  useSubmitIncidentFeedbackMutation,
} from '@/api/queries';
import { DryRunActionModal } from '@/components/actions/DryRunActionModal';
import { formatCountdown, formatDurationMs, formatPercent, formatTimestamp } from '@/lib/format';
import { hasRequiredRole, isSamePrincipal, requiredRoleForRisk } from '@/lib/severity';
import { subscribeIncident, unsubscribeIncident } from '@/lib/socket';
import { useAuthStore } from '@/stores/authStore';
import { useUiStore } from '@/stores/uiStore';
import {
  ActionStatusPill,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  ErrorState,
  IncidentStatusPill,
  Input,
  MockBanner,
  Modal,
  PageSkeleton,
  ProviderModeBadge,
  RiskPill,
  SeverityPill,
  Textarea,
  VerdictPill,
} from '@/components/ui';

const SCORE_LABELS: Array<{
  key: keyof {
    anomalyStrength: number;
    onsetOrder: number;
    graphPosition: number;
    deployProximity: number;
    logNovelty: number;
    similarIncident: number;
  };
  label: string;
}> = [
  { key: 'anomalyStrength', label: 'Anomaly' },
  { key: 'onsetOrder', label: 'Onset' },
  { key: 'graphPosition', label: 'Graph Pos' },
  { key: 'deployProximity', label: 'Deploy Prox' },
  { key: 'logNovelty', label: 'Log Novelty' },
  { key: 'similarIncident', label: 'Similar Inc' },
];

const INVESTIGATION_LANES: AgentName[] = [
  'planner',
  'logs',
  'metrics',
  'traces',
  'code_change',
  'knowledge',
  'synthesizer',
  'critic',
];

function truncateHash(hash: string): string {
  if (hash.length <= 18) return hash;
  return `${hash.slice(0, 10)}…${hash.slice(-6)}`;
}

function untrustedSourceLabel(type: string): string {
  if (type === 'git_diff' || type === 'deploy') return 'Untrusted Diff/Deploy';
  if (type === 'runbook' || type === 'postmortem') return 'Untrusted RAG Chunk';
  if (type === 'log') return 'Untrusted Log Excerpt';
  return 'Untrusted Data';
}

export function IncidentDetailPage() {
  const { id = '' } = useParams();
  const user = useAuthStore((s) => s.user);
  const theme = useUiStore((s) => s.theme);
  const timezone = useUiStore((s) => s.timezone);
  const killSwitchActive = useUiStore((s) => s.killSwitchActive);
  const addToast = useUiStore((s) => s.addToast);

  const detailQuery = useIncidentDetailQuery(id);
  const timelineQuery = useIncidentTimelineQuery(id);
  const feedbackQuery = useIncidentFeedbackQuery(id);
  const servicesQuery = useServicesQuery();
  const reinvestigate = useReinvestigateMutation(id);
  const resolveMutation = useResolveIncidentMutation(id);
  const submitFeedback = useSubmitIncidentFeedbackMutation(id);
  const confirmFeedbackKnowledge = useConfirmFeedbackKnowledgeMutation(id);
  const approveAction = useApproveActionMutation();
  const rejectAction = useRejectActionMutation();

  const [dryRunOpen, setDryRunOpen] = useState(false);
  const [resolveOpen, setResolveOpen] = useState(false);
  const [resolutionText, setResolutionText] = useState('');
  const [feedbackVerdict, setFeedbackVerdict] = useState<FeedbackVerdict>('correct');
  const [actualRootCause, setActualRootCause] = useState('');
  const [feedbackNotes, setFeedbackNotes] = useState('');
  const [approveTarget, setApproveTarget] = useState<Action | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [rejectTargetId, setRejectTargetId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [selectedHypothesisId, setSelectedHypothesisId] = useState<string | null>(null);
  const [highlightedEvidenceId, setHighlightedEvidenceId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!id) return;
    subscribeIncident(id);
    return () => {
      unsubscribeIncident(id);
    };
  }, [id]);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  if (detailQuery.isLoading) return <PageSkeleton cards={3} />;
  if (detailQuery.isError) {
    return (
      <ErrorState
        message={
          detailQuery.error instanceof Error
            ? detailQuery.error.message
            : 'Failed to load incident details.'
        }
        onRetry={() => void detailQuery.refetch()}
      />
    );
  }

  const detail = detailQuery.data;
  if (!detail) {
    return (
      <EmptyState
        title="Incident not found"
        description="The requested incident does not exist or may have been removed."
        action={
          <Link to="/incidents">
            <Button variant="secondary" size="sm">
              Back to Incidents
            </Button>
          </Link>
        }
      />
    );
  }

  const { incident, evidence, hypotheses, agentSteps, actions, postmortemId } = detail;
  const timeline = timelineQuery.data ?? [];
  const feedbackItems = feedbackQuery.data?.items ?? [];
  const canOperate = hasRequiredRole(user?.role, 'responder');
  const canApproveKnowledge = hasRequiredRole(user?.role, 'approver');
  const isNoIncident = incident.verdict === 'no_incident';
  const isInconclusive =
    !isNoIncident &&
    (incident.verdict === 'inconclusive' ||
      incident.inconclusive ||
      incident.status === 'inconclusive');

  const activeHypothesis =
    hypotheses.find((h) => h.id === selectedHypothesisId) ?? hypotheses[0] ?? null;

  const scoreChartData = SCORE_LABELS.map(({ key, label }) => ({
    metric: label,
    H1: hypotheses[0] ? Math.round(hypotheses[0].scoreBreakdown[key] * 100) : 0,
    H2: hypotheses[1] ? Math.round(hypotheses[1].scoreBreakdown[key] * 100) : 0,
    H3: hypotheses[2] ? Math.round(hypotheses[2].scoreBreakdown[key] * 100) : 0,
  }));

  const axisColor = theme === 'dark' ? '#94a3b8' : '#475569';
  const gridColor = theme === 'dark' ? '#243047' : '#e2e8f0';

  const totalTokens = agentSteps.reduce((acc, s) => acc + s.tokens, 0);
  const totalLatencyMs = agentSteps.reduce((acc, s) => Math.max(acc, s.latencyMs), 0);

  const stepByAgent = new Map(agentSteps.map((s) => [s.agent, s]));
  const requiresTotpForTarget = Boolean(
    approveTarget &&
      (approveTarget.risk === 'medium' || approveTarget.risk === 'high' || user?.totpEnabled),
  );
  const totpValid = /^\d{6}$/.test(totpCode.trim());

  const focusEvidence = (evId: string) => {
    setHighlightedEvidenceId(evId);
    const el = document.getElementById(`evidence-${evId}`);
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3">
        <Link
          to="/incidents"
          className="inline-flex items-center gap-1.5 text-xs text-fg-muted hover:text-fg w-fit"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Back to Incidents
        </Link>

        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
          <div className="space-y-2 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <SeverityPill severity={incident.severity} />
              <IncidentStatusPill status={incident.status} />
              <span className="font-mono text-xs text-fg-muted">{incident.id}</span>
              <MockBanner />
              {incident.verdict ? (
                <VerdictPill verdict={incident.verdict} />
              ) : (
                isInconclusive && (
                  <Badge tone="warn">
                    <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                    Inconclusive Verdict
                  </Badge>
                )
              )}
            </div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-fg">
              {incident.title}
            </h1>
            <p className="text-sm text-fg-secondary max-w-3xl">
              {incident.rootCause ?? incident.summary ?? 'Root cause analysis in progress.'}
            </p>
            <div className="flex items-center gap-4 text-xs text-fg-muted flex-wrap">
              <span>
                Started:{' '}
                <strong className="font-mono text-fg-secondary">
                  {formatTimestamp(incident.startedAt, timezone)}
                </strong>
              </span>
              <span>
                Services:{' '}
                <strong className="font-mono text-fg-secondary">
                  {incident.services.join(', ')}
                </strong>
              </span>
              <span>
                Confidence:{' '}
                <strong className="font-mono text-fg-secondary">
                  {incident.confidence !== null && incident.confidence !== undefined
                    ? formatPercent(incident.confidence, 0)
                    : '—'}
                </strong>
              </span>
              <span>
                Alerts:{' '}
                <strong className="font-mono text-fg-secondary">{incident.alertCount}</strong>
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            {postmortemId && (
              <Link to="/postmortems">
                <Button variant="outline" size="sm">
                  <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                  Postmortem
                </Button>
              </Link>
            )}
            <Button
              variant="secondary"
              size="sm"
              disabled={!canOperate}
              loading={reinvestigate.isPending}
              title={!canOperate ? 'Requires responder/operator role or higher' : undefined}
              onClick={() => reinvestigate.mutate()}
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Re-investigate
            </Button>
            {incident.status !== 'resolved' && (
              <Button
                variant="primary"
                size="sm"
                disabled={!canOperate}
                title={!canOperate ? 'Requires responder/operator role or higher' : undefined}
                onClick={() => setResolveOpen(true)}
              >
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                Resolve Incident
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* Explicit No-Incident Verdict Banner (Step-0 verdict="no_incident") */}
      {isNoIncident && (
        <div
          role="status"
          className="rounded-xl border border-ok-border bg-ok-bg/70 px-4 py-3.5 text-sm text-ok flex items-start gap-3"
        >
          <CheckCircle2 className="h-5 w-5 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-1">
            <p className="font-semibold">No Incident Detected — Healthy Telemetry Confirmed</p>
            <p className="text-xs leading-relaxed opacity-90">
              Telemetry signals were present and within normal thresholds. No active fault or
              remediation action is required.
            </p>
          </div>
        </div>
      )}

      {/* Explicit Inconclusive Banner */}
      {isInconclusive && (
        <div
          role="alert"
          className="rounded-xl border border-warn-border bg-warn-bg/70 px-4 py-3.5 text-sm text-warn flex items-start gap-3"
        >
          <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-1">
            <p className="font-semibold">Inconclusive Root Cause — Weak or Conflicting Evidence</p>
            <p className="text-xs leading-relaxed opacity-90">
              The Critic/Verifier agent found insufficient grounded telemetry to confidently rank a
              single culprit. Manual triage is recommended before approving any remediation action.
            </p>
          </div>
        </div>
      )}

      {/* Parallel Agent Lanes */}
      <Card>
        <CardHeader>
          <div>
            <CardTitle className="flex items-center gap-2">
              <Bot className="h-4 w-4 text-accent" aria-hidden="true" />
              Parallel Investigation Lanes
            </CardTitle>
            <CardDescription>
              Live agent status, provider/model routing (ollama/groq/nvidia/recorded), tool, tokens,
              and latency
            </CardDescription>
          </div>
          <div className="flex items-center gap-3 text-xs font-mono text-fg-muted">
            {agentSteps.some((s) => s.provider === 'recorded') && (
              <Badge tone="warn" className="text-[10px] font-mono uppercase">
                Recorded Mode
              </Badge>
            )}
            {!agentSteps.some((s) => s.provider === 'recorded') &&
              agentSteps.some((s) =>
                ['groq', 'nvidia', 'ollama'].includes(s.provider.toLowerCase()),
              ) && (
                <Badge tone="ok" className="text-[10px] font-mono uppercase">
                  Live Model
                </Badge>
              )}
            <span>{totalTokens.toLocaleString()} tokens</span>
            <span>Peak {formatDurationMs(totalLatencyMs)}</span>
          </div>
        </CardHeader>
        <CardContent>
          {agentSteps.length === 0 ? (
            <EmptyState
              title="No agent steps recorded yet"
              description="Queue a multi-agent investigation to inspect logs, metrics, traces, deploys, and runbooks in parallel."
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
              {INVESTIGATION_LANES.map((agentName) => {
                const step = stepByAgent.get(agentName);
                if (!step) {
                  return (
                    <div
                      key={agentName}
                      className="rounded-lg border border-dashed border-border bg-surface-sunken/50 p-3.5 space-y-2 flex flex-col justify-between"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-semibold uppercase text-fg-muted">
                          {agentName}
                        </span>
                        <Badge tone="neutral">queued</Badge>
                      </div>
                      <p className="text-xs text-fg-muted">Awaiting lane execution…</p>
                    </div>
                  );
                }
                const isFailed = step.status === 'failed' || step.status === 'timed_out';
                const isFallback =
                  step.provider.toLowerCase() === 'local' ||
                  step.model.toLowerCase().includes('fallback') ||
                  step.outputSummary.toLowerCase().includes('fallback');
                const laneClass = isFailed
                  ? 'border-danger-border bg-danger-bg/25'
                  : isFallback
                    ? 'border-warn-border bg-warn-bg/25'
                    : 'border-border bg-surface-elevated';

                return (
                  <div
                    key={step.id}
                    data-agent-lane={step.agent}
                    data-lane-failed={isFailed ? 'true' : undefined}
                    data-lane-fallback={isFallback ? 'true' : undefined}
                    className={`rounded-lg border p-3.5 space-y-2 flex flex-col justify-between ${laneClass}`}
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-semibold uppercase text-fg">
                          {step.agent}
                        </span>
                        <div className="flex items-center gap-1">
                          {isFallback && !isFailed && (
                            <Badge tone="warn" className="text-[10px] font-mono uppercase">
                              Fallback
                            </Badge>
                          )}
                          <Badge
                            tone={
                              step.status === 'succeeded'
                                ? 'ok'
                                : isFailed
                                  ? 'danger'
                                  : step.status === 'running'
                                    ? 'accent'
                                    : 'neutral'
                            }
                          >
                            {step.status}
                          </Badge>
                        </div>
                      </div>
                      <div className="flex items-center justify-between gap-1.5">
                        <p className="text-[11px] font-mono text-fg-muted truncate">
                          {step.provider} / {step.model}
                        </p>
                        <ProviderModeBadge provider={step.provider} model={step.model} />
                      </div>
                      {step.tool && (
                        <p className="text-[10px] font-mono text-accent truncate">
                          tool: {step.tool}
                        </p>
                      )}
                      <p className="text-xs text-fg-secondary leading-relaxed line-clamp-3">
                        {step.outputSummary}
                      </p>
                    </div>

                    <div className="pt-2 border-t border-border flex items-center justify-between text-[11px] font-mono text-fg-muted">
                      <span className="inline-flex items-center gap-1">
                        <Cpu className="h-3 w-3" aria-hidden="true" />
                        {step.tokens} tok
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3 w-3" aria-hidden="true" />
                        {formatDurationMs(step.latencyMs)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Ranked Hypotheses + Weighted Score Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-5">
        <Card className="lg:col-span-3">
          <CardHeader>
            <div>
              <CardTitle>Ranked Hypotheses &amp; Critic Verdicts</CardTitle>
              <CardDescription>
                Click any evidence or counter-evidence badge to jump to its source excerpt
              </CardDescription>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            {hypotheses.length === 0 ? (
              <EmptyState
                title="No hypotheses generated yet"
                description="Once specialist lanes finish gathering telemetry, the synthesizer will rank candidate causes here."
              />
            ) : (
              hypotheses.map((hyp) => {
                const selected = activeHypothesis?.id === hyp.id;
                return (
                  <div
                    key={hyp.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => setSelectedHypothesisId(hyp.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedHypothesisId(hyp.id);
                      }
                    }}
                    className={`w-full text-left rounded-lg border p-4 transition-colors cursor-pointer space-y-2 ${
                      selected
                        ? 'border-accent bg-accent-soft/50'
                        : 'border-border bg-surface-elevated/60 hover:bg-surface-hover'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono text-xs font-bold text-accent">
                            H{hyp.rank}
                          </span>
                          <span className="text-sm font-semibold text-fg">{hyp.culprit}</span>
                          <Badge
                            tone={
                              hyp.criticStatus === 'supported'
                                ? 'ok'
                                : hyp.criticStatus === 'weak'
                                  ? 'warn'
                                  : hyp.criticStatus === 'rejected'
                                    ? 'danger'
                                    : 'neutral'
                            }
                          >
                            Critic: {hyp.criticStatus}
                          </Badge>
                        </div>
                        <p className="text-xs text-fg-secondary">{hyp.summary}</p>
                      </div>
                      <span className="font-mono text-lg font-bold text-fg shrink-0">
                        {formatPercent(hyp.score, 0)}
                      </span>
                    </div>
                    {hyp.criticNote && (
                      <p className="text-[11px] text-fg-muted border-l-2 border-border-strong pl-2.5">
                        {hyp.criticNote}
                      </p>
                    )}
                    <div className="flex items-center gap-2 flex-wrap pt-1">
                      {hyp.evidenceIds.map((evId) => (
                        <button
                          key={evId}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            focusEvidence(evId);
                          }}
                          className="cursor-pointer"
                          aria-label={`Jump to supporting evidence ${evId}`}
                        >
                          <Badge tone="accent" className="font-mono text-[10px] hover:brightness-110">
                            +{evId}
                          </Badge>
                        </button>
                      ))}
                      {hyp.counterEvidenceIds.map((evId) => (
                        <button
                          key={evId}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            focusEvidence(evId);
                          }}
                          className="cursor-pointer"
                          aria-label={`Jump to counter-evidence ${evId}`}
                        >
                          <Badge tone="danger" className="font-mono text-[10px] hover:brightness-110">
                            Counter: −{evId}
                          </Badge>
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <div>
              <CardTitle>Score Breakdown (%)</CardTitle>
              <CardDescription>Transparent weighting across H1–H3 signals</CardDescription>
            </div>
          </CardHeader>
          <CardContent>
            {hypotheses.length === 0 ? (
              <EmptyState
                title="No score breakdown"
                description="Hypotheses must be generated before comparing weighted factors."
              />
            ) : (
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={scoreChartData}
                    layout="vertical"
                    margin={{ top: 4, right: 12, left: 10, bottom: 4 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke={gridColor} horizontal={false} />
                    <XAxis type="number" domain={[0, 100]} tick={{ fill: axisColor, fontSize: 10 }} />
                    <YAxis
                      type="category"
                      dataKey="metric"
                      width={78}
                      tick={{ fill: axisColor, fontSize: 10 }}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: theme === 'dark' ? '#151d2e' : '#ffffff',
                        borderColor: theme === 'dark' ? '#334361' : '#d5dce6',
                        borderRadius: 8,
                        fontSize: 12,
                        color: theme === 'dark' ? '#f1f5f9' : '#0f172a',
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar
                      dataKey="H1"
                      fill={theme === 'dark' ? '#38bdf8' : '#0284c7'}
                      radius={[0, 4, 4, 0]}
                    />
                    {hypotheses[1] && (
                      <Bar
                        dataKey="H2"
                        fill={theme === 'dark' ? '#fbbf24' : '#d97706'}
                        radius={[0, 4, 4, 0]}
                      />
                    )}
                    {hypotheses[2] && (
                      <Bar
                        dataKey="H3"
                        fill={theme === 'dark' ? '#94a3b8' : '#64748b'}
                        radius={[0, 4, 4, 0]}
                      />
                    )}
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Root-Cause Feedback & Human-Confirmed Knowledge Panel */}
      <Card id="root-cause-feedback">
        <CardHeader>
          <div>
            <CardTitle className="flex items-center gap-2">
              <MessageSquarePlus className="h-4 w-4 text-accent" aria-hidden="true" />
              Root-Cause Feedback &amp; Knowledge Confirmation
            </CardTitle>
            <CardDescription>
              Verify whether the AI root-cause diagnosis was accurate and record verified lessons
            </CardDescription>
          </div>
          <Badge tone="accent">Human-in-the-loop KB</Badge>
        </CardHeader>
        <CardContent className="space-y-5">
          <div
            role="note"
            className="rounded-lg border border-warn-border bg-warn-bg/60 px-3.5 py-2.5 text-xs text-warn flex items-start gap-2"
          >
            <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Feedback is added to the knowledge base only after human confirmation. Evaluation
              splits are never auto-tuned.
            </span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-5 gap-5">
            {/* Existing feedback list */}
            <div className="lg:col-span-3 space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-fg-muted">
                Submitted Feedback ({feedbackItems.length})
              </h3>

              {feedbackQuery.isLoading ? (
                <p className="text-xs text-fg-muted">Loading feedback entries…</p>
              ) : feedbackQuery.isError ? (
                <ErrorState
                  message={
                    feedbackQuery.error instanceof Error
                      ? feedbackQuery.error.message
                      : 'Failed to load root-cause feedback.'
                  }
                  onRetry={() => void feedbackQuery.refetch()}
                />
              ) : feedbackItems.length === 0 ? (
                <EmptyState
                  title="No root-cause feedback yet"
                  description="Responders can mark this diagnosis Correct or Wrong and provide the verified actual root cause."
                />
              ) : (
                <div className="space-y-3">
                  {feedbackItems.map((item) => (
                    <div
                      key={item.id}
                      data-feedback-id={item.id}
                      className="rounded-lg border border-border-strong bg-surface-elevated p-4 space-y-3"
                    >
                      <div className="flex items-start justify-between gap-3 flex-wrap">
                        <div className="flex items-center gap-2 flex-wrap">
                          <Badge
                            tone={item.verdict === 'correct' ? 'ok' : 'danger'}
                            aria-label={`Verdict: ${item.verdict === 'correct' ? 'Correct' : 'Wrong'}`}
                          >
                            {item.verdict === 'correct' ? (
                              <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                            ) : (
                              <XCircle className="h-3 w-3" aria-hidden="true" />
                            )}
                            {item.verdict === 'correct' ? 'Correct' : 'Wrong'}
                          </Badge>

                          <Badge
                            tone={item.confirmedForKnowledge ? 'ok' : 'warn'}
                            aria-label={
                              item.confirmedForKnowledge
                                ? 'Confirmed in Knowledge Base'
                                : 'Awaiting human confirmation'
                            }
                          >
                            {item.confirmedForKnowledge ? (
                              <BookCheck className="h-3 w-3" aria-hidden="true" />
                            ) : (
                              <Clock className="h-3 w-3" aria-hidden="true" />
                            )}
                            {item.confirmedForKnowledge
                              ? 'Confirmed in Knowledge Base'
                              : 'Awaiting human confirmation'}
                          </Badge>
                        </div>

                        <span className="font-mono text-[11px] text-fg-muted">
                          {item.submittedBy} • {formatTimestamp(item.createdAt, timezone)}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                        <div className="rounded-md border border-border bg-surface-sunken p-2.5 space-y-1">
                          <p className="text-[10px] font-semibold uppercase tracking-wider text-fg-muted">
                            Predicted Root Cause
                          </p>
                          <p className="text-fg-secondary">
                            {item.predictedRootCause ?? incident.rootCause ?? 'None recorded'}
                          </p>
                        </div>
                        <div className="rounded-md border border-border bg-surface-sunken p-2.5 space-y-1">
                          <p className="text-[10px] font-semibold uppercase tracking-wider text-fg-muted">
                            Actual Root Cause
                          </p>
                          <p className="text-fg font-medium">{item.actualRootCause}</p>
                        </div>
                      </div>

                      {item.notes && (
                        <p className="text-xs text-fg-secondary border-l-2 border-border-strong pl-2.5">
                          {item.notes}
                        </p>
                      )}

                      <div className="flex items-center justify-between gap-3 flex-wrap pt-1">
                        {item.confirmedForKnowledge ? (
                          <p className="text-[11px] font-mono text-ok">
                            Confirmed by {item.confirmedBy ?? 'approver'}
                            {item.confirmedAt
                              ? ` at ${formatTimestamp(item.confirmedAt, timezone)}`
                              : ''}
                            {item.knowledgeDocId ? ` • KB Doc ${item.knowledgeDocId}` : ''}
                          </p>
                        ) : (
                          <p className="text-[11px] text-fg-muted">
                            Not yet indexed in Knowledge Base.
                          </p>
                        )}

                        {canApproveKnowledge && !item.confirmedForKnowledge && (
                          <Button
                            variant="primary"
                            size="sm"
                            loading={confirmFeedbackKnowledge.isPending}
                            onClick={() => confirmFeedbackKnowledge.mutate(item.id)}
                          >
                            <BookCheck className="h-3.5 w-3.5" aria-hidden="true" />
                            Confirm &amp; Add to Knowledge Base
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Submit feedback form */}
            <div className="lg:col-span-2 rounded-lg border border-border bg-surface-elevated p-4 space-y-4 h-fit">
              <div>
                <h3 className="text-sm font-semibold text-fg">Submit Diagnosis Feedback</h3>
                <p className="text-xs text-fg-muted mt-0.5">
                  Available to responders, operators, approvers, and admins.
                </p>
              </div>

              {!canOperate ? (
                <div className="rounded-md border border-border bg-surface-sunken p-3 text-xs text-fg-secondary">
                  Read-only role (<span className="font-mono">{user?.role ?? 'viewer'}</span>).
                  Responder role or higher is required to submit root-cause feedback.
                </div>
              ) : (
                <form
                  className="space-y-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (actualRootCause.trim().length < 2) return;
                    submitFeedback.mutate(
                      {
                        verdict: feedbackVerdict,
                        actualRootCause: actualRootCause.trim(),
                        notes: feedbackNotes.trim(),
                      },
                      {
                        onSuccess: () => {
                          setActualRootCause('');
                          setFeedbackNotes('');
                        },
                      },
                    );
                  }}
                >
                  <div className="space-y-1.5">
                    <span className="text-xs font-medium text-fg-secondary block">
                      Diagnosis Verdict
                    </span>
                    <div className="grid grid-cols-2 gap-2" role="group" aria-label="Diagnosis verdict">
                      <Button
                        type="button"
                        variant={feedbackVerdict === 'correct' ? 'primary' : 'secondary'}
                        size="sm"
                        aria-pressed={feedbackVerdict === 'correct'}
                        onClick={() => setFeedbackVerdict('correct')}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Correct
                      </Button>
                      <Button
                        type="button"
                        variant={feedbackVerdict === 'wrong' ? 'danger' : 'secondary'}
                        size="sm"
                        aria-pressed={feedbackVerdict === 'wrong'}
                        onClick={() => setFeedbackVerdict('wrong')}
                      >
                        <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        Wrong
                      </Button>
                    </div>
                  </div>

                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-fg-secondary">
                      Actual root cause
                    </span>
                    <Input
                      aria-label="Actual root cause"
                      required
                      minLength={2}
                      maxLength={500}
                      value={actualRootCause}
                      onChange={(e) => setActualRootCause(e.target.value)}
                      placeholder="Describe the verified actual root cause..."
                    />
                  </label>

                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-fg-secondary">
                      Notes <span className="text-fg-muted">(optional)</span>
                    </span>
                    <Textarea
                      aria-label="Feedback notes"
                      maxLength={2000}
                      value={feedbackNotes}
                      onChange={(e) => setFeedbackNotes(e.target.value)}
                      placeholder="Verification steps, missed signals, or runbook context..."
                    />
                  </label>

                  <Button
                    type="submit"
                    variant="primary"
                    size="sm"
                    className="w-full"
                    loading={submitFeedback.isPending}
                    disabled={actualRootCause.trim().length < 2}
                  >
                    Submit Feedback
                  </Button>
                </form>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Remediation Action Cards */}
      <Card>
        <CardHeader>
          <div>
            <CardTitle className="flex items-center gap-2">
              <GitCompare className="h-4 w-4 text-accent" aria-hidden="true" />
              Proposed Remediation Actions
            </CardTitle>
            <CardDescription>
              Allow-listed actions only (restart, rollback, scale, feature_flag) with action-bound
              hash, dry-run diff, rollback plan, and TOTP gating
            </CardDescription>
          </div>
          <Button
            variant="secondary"
            size="sm"
            disabled={!canOperate}
            title={!canOperate ? 'Requires responder/operator role or higher' : undefined}
            onClick={() => setDryRunOpen(true)}
          >
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            Dry-Run Action
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          {incident.proposedAction === 'none' && actions.length === 0 && (
            <div
              role="status"
              className="rounded-lg border border-border-strong bg-surface-elevated px-3.5 py-2.5 text-xs text-fg-secondary"
            >
              AI investigation explicitly proposed <strong>no remediation action</strong> (
              <code className="font-mono">none</code>).
            </div>
          )}
          {actions.length === 0 ? (
            <EmptyState
              title="No remediation actions proposed"
              description="OpsPilot will only propose allow-listed actions when confidence and safety thresholds are met."
            />
          ) : (
            actions.map((action) => {
              const reqRole = requiredRoleForRisk(action.risk);
              const roleAllowed = hasRequiredRole(user?.role, reqRole);
              const selfRequested = isSamePrincipal(action.requestedBy, user);
              const allowed = roleAllowed && !selfRequested;
              const countdown = formatCountdown(action.expiresAt, nowMs);

              return (
                <div
                  key={action.id}
                  className="rounded-xl border border-border-strong bg-surface-elevated p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-sm font-bold text-fg uppercase">
                          {action.type}
                        </span>
                        <RiskPill risk={action.risk} />
                        <ActionStatusPill status={action.status} />
                        <span className="font-mono text-xs text-fg-muted">{action.id}</span>
                        {action.status === 'pending' && (
                          <Badge tone={countdown.expired ? 'danger' : 'warn'} className="font-mono">
                            <Clock className="h-3 w-3" aria-hidden="true" />
                            {countdown.expired ? 'Expired' : countdown.label}
                          </Badge>
                        )}
                      </div>
                      <p className="text-xs text-fg-secondary">
                        Requested by <span className="font-mono">{action.requestedBy}</span> •
                        Requires <span className="font-mono font-semibold text-fg">{reqRole}</span>{' '}
                        approval (requester ≠ approver)
                      </p>
                      <div className="flex items-center gap-2 flex-wrap text-[11px] font-mono pt-0.5">
                        {(action.currentVersion || action.targetVersion) && (
                          <span className="inline-flex items-center gap-1 rounded border border-border bg-surface-sunken px-2 py-0.5 text-fg-secondary">
                            <span>{action.currentVersion ?? 'unknown'}</span>
                            <ArrowRight className="h-3 w-3 text-accent" aria-hidden="true" />
                            <span className="font-semibold text-fg">
                              {action.targetVersion ?? 'target'}
                            </span>
                          </span>
                        )}
                        {action.actionHash && (
                          <button
                            type="button"
                            onClick={() => {
                              if (navigator.clipboard) {
                                void navigator.clipboard.writeText(action.actionHash!);
                                addToast({ title: 'Action hash copied', tone: 'info' });
                              }
                            }}
                            className="inline-flex items-center gap-1.5 rounded border border-border bg-surface-sunken px-2 py-0.5 text-fg-muted hover:text-fg cursor-pointer"
                          >
                            <Fingerprint className="h-3 w-3 text-accent" aria-hidden="true" />
                            <span>{truncateHash(action.actionHash)}</span>
                            <Copy className="h-3 w-3" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </div>

                    {action.status === 'pending' && (
                      <div className="flex items-center gap-2">
                        <Button
                          variant="danger"
                          size="sm"
                          disabled={!roleAllowed}
                          onClick={() => setRejectTargetId(action.id)}
                        >
                          Reject
                        </Button>
                        <Button
                          variant="primary"
                          size="sm"
                          disabled={!allowed || countdown.expired || killSwitchActive}
                          loading={approveAction.isPending}
                          title={
                            killSwitchActive
                              ? 'Global kill switch is active'
                              : selfRequested
                                ? 'Separation of duties: requester cannot approve own action'
                                : !roleAllowed
                                  ? `Requires ${reqRole} role`
                                  : undefined
                          }
                          onClick={() => {
                            setTotpCode('');
                            setApproveTarget(action);
                          }}
                        >
                          <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                          Approve Action
                        </Button>
                      </div>
                    )}
                  </div>

                  {/* Typed params / diff preview */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
                    <div className="rounded-lg border border-border bg-surface-sunken p-3 space-y-1.5">
                      <p className="font-semibold text-fg uppercase text-[10px] tracking-wider flex items-center gap-1.5">
                        <Terminal className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                        Dry-Run Parameters &amp; Diff
                      </p>
                      <pre className="font-mono text-[11px] text-fg-secondary whitespace-pre-wrap break-all">
                        {JSON.stringify(action.params, null, 2)}
                      </pre>
                      {action.dryRunResult && (
                        <p className="text-fg-muted pt-1 border-t border-border">
                          {action.dryRunResult.summary} — {action.dryRunResult.expectedEffect}
                        </p>
                      )}
                    </div>

                    <div className="rounded-lg border border-border bg-surface-sunken p-3 space-y-1.5">
                      <p className="font-semibold text-fg uppercase text-[10px] tracking-wider flex items-center gap-1.5">
                        <ShieldAlert className="h-3.5 w-3.5 text-warn" aria-hidden="true" />
                        Rollback Plan &amp; Warnings
                      </p>
                      <p className="text-fg-secondary leading-relaxed">{action.rollbackPlan}</p>
                      {action.dryRunResult && action.dryRunResult.warnings.length > 0 && (
                        <ul className="list-disc pl-4 text-warn space-y-0.5 pt-1">
                          {action.dryRunResult.warnings.map((w, idx) => (
                            <li key={idx}>{w}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </CardContent>
      </Card>

      {/* Evidence Viewer + Chronological Timeline */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-5">
        <Card className="lg:col-span-3">
          <CardHeader>
            <div>
              <CardTitle>Evidence Viewer</CardTitle>
              <CardDescription>Source queries, excerpts, diffs, and chunk references</CardDescription>
            </div>
            <Badge tone="warn">
              <AlertTriangle className="h-3 w-3" aria-hidden="true" />
              Untrusted External Data
            </Badge>
          </CardHeader>
          <CardContent className="space-y-3">
            <div
              role="note"
              className="rounded-lg border border-warn-border bg-warn-bg/60 px-3.5 py-2.5 text-xs text-warn flex items-start gap-2"
            >
              <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                <strong>Prompt-injection defense:</strong> Logs, metrics, traces, git diffs, and
                runbook excerpts are strictly <strong>untrusted data</strong>. They are rendered
                as inert plain text only and cannot execute scripts or trigger tool calls.
              </span>
            </div>

            {evidence.length === 0 ? (
              <EmptyState
                title="No evidence attached"
                description="Evidence items collected during investigation appear here with immutable source links."
              />
            ) : (
              evidence.map((ev) => {
                const isHighlighted = highlightedEvidenceId === ev.id;
                return (
                  <div
                    key={ev.id}
                    id={`evidence-${ev.id}`}
                    className={`rounded-lg border p-3.5 space-y-2 transition-colors ${
                      isHighlighted
                        ? 'border-accent bg-accent-soft/40 ring-2 ring-accent/30'
                        : 'border-border bg-surface-sunken'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2 flex-wrap">
                        <Badge tone="accent" className="uppercase font-mono text-[10px]">
                          {ev.type}
                        </Badge>
                        <span className="font-mono text-xs font-semibold text-fg">{ev.id}</span>
                        <Badge tone="warn" className="text-[10px]">
                          {untrustedSourceLabel(ev.type)}
                        </Badge>
                        {ev.chunkId && (
                          <Badge tone="neutral" className="font-mono text-[10px]">
                            {ev.chunkId}
                          </Badge>
                        )}
                      </div>
                      <span className="font-mono text-[11px] text-fg-muted">{ev.sourceRef}</span>
                    </div>
                    <p className="font-mono text-[11px] text-fg-muted bg-surface px-2.5 py-1.5 rounded border border-border break-all">
                      Query: {ev.query}
                    </p>
                    <pre className="font-mono text-xs text-fg-secondary whitespace-pre-wrap break-words leading-relaxed">
                      {ev.excerpt}
                    </pre>
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <div>
              <CardTitle>Chronological Timeline</CardTitle>
              <CardDescription>Displayed in {timezone}</CardDescription>
            </div>
          </CardHeader>
          <CardContent>
            {timeline.length === 0 ? (
              <EmptyState
                title="No timeline events"
                description="Alert, deploy, agent, and action transitions will populate here."
              />
            ) : (
              <ol className="relative border-l border-border-strong ml-2 space-y-5">
                {timeline.map((entry) => (
                  <li key={entry.id} className="ml-4 space-y-1">
                    <span
                      className="absolute -left-[5px] mt-1.5 h-2.5 w-2.5 rounded-full bg-accent border border-surface"
                      aria-hidden="true"
                    />
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-[11px] text-fg-muted">
                        {formatTimestamp(entry.timestamp, timezone)}
                      </span>
                      <Badge tone="neutral" className="text-[10px] uppercase">
                        {entry.kind.replace('_', ' ')}
                      </Badge>
                    </div>
                    <p className="text-sm font-medium text-fg">{entry.title}</p>
                    {entry.detail && <p className="text-xs text-fg-secondary">{entry.detail}</p>}
                  </li>
                ))}
              </ol>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Approve Action Modal (actionHash + fresh TOTP) */}
      <Modal
        open={Boolean(approveTarget)}
        onClose={() => {
          setApproveTarget(null);
          setTotpCode('');
        }}
        title="Confirm Action-Bound Approval"
        description={
          approveTarget
            ? `Approve ${approveTarget.type.toUpperCase()} (${approveTarget.risk} risk) for incident ${approveTarget.incidentId}.`
            : undefined
        }
        footer={
          <>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setApproveTarget(null);
                setTotpCode('');
              }}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={approveAction.isPending}
              disabled={requiresTotpForTarget && !totpValid}
              onClick={() => {
                if (!approveTarget) return;
                approveAction.mutate(
                  {
                    id: approveTarget.id,
                    totpCode: totpCode.trim() || undefined,
                    actionHash: approveTarget.actionHash ?? undefined,
                  },
                  {
                    onSuccess: () => {
                      setApproveTarget(null);
                      setTotpCode('');
                    },
                  },
                );
              }}
            >
              Confirm Approval
            </Button>
          </>
        }
      >
        {approveTarget && (
          <div className="space-y-3 text-xs">
            {approveTarget.actionHash && (
              <div className="rounded-lg border border-border bg-surface-sunken px-3 py-2 space-y-1">
                <span className="text-[10px] uppercase tracking-wider text-fg-muted">
                  Action Hash Fingerprint
                </span>
                <code className="block font-mono text-[11px] text-fg break-all">
                  {approveTarget.actionHash}
                </code>
              </div>
            )}
            <p className="text-fg-secondary">{approveTarget.dryRunResult?.expectedEffect}</p>
            {requiresTotpForTarget && (
              <label className="block space-y-1.5 pt-2 border-t border-border">
                <span className="text-xs font-medium text-fg flex items-center gap-1.5">
                  <KeyRound className="h-3.5 w-3.5 text-warn" aria-hidden="true" />
                  Fresh 6-digit TOTP Authenticator Code
                </span>
                <Input
                  inputMode="numeric"
                  maxLength={6}
                  autoComplete="one-time-code"
                  aria-label="TOTP approval code"
                  placeholder="123456"
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  className="font-mono tracking-[0.35em] text-center text-base"
                />
              </label>
            )}
          </div>
        )}
      </Modal>

      {/* Resolve Modal */}
      <Modal
        open={resolveOpen}
        onClose={() => setResolveOpen(false)}
        title="Resolve Incident"
        description="Provide a concise resolution summary before marking this incident resolved."
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setResolveOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={resolveMutation.isPending}
              disabled={resolutionText.trim().length < 5}
              onClick={() => {
                resolveMutation.mutate(resolutionText.trim(), {
                  onSuccess: () => {
                    setResolveOpen(false);
                    setResolutionText('');
                  },
                });
              }}
            >
              Confirm Resolution
            </Button>
          </>
        }
      >
        <label className="block space-y-1.5">
          <span className="text-xs font-medium text-fg-secondary">Resolution summary</span>
          <Textarea
            value={resolutionText}
            onChange={(e) => setResolutionText(e.target.value)}
            placeholder="Describe mitigation applied and verification checks passed..."
          />
        </label>
      </Modal>

      {/* Reject Action Modal */}
      <Modal
        open={Boolean(rejectTargetId)}
        onClose={() => setRejectTargetId(null)}
        title="Reject Remediation Action"
        description="Document why this proposed action should not be executed."
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setRejectTargetId(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              size="sm"
              loading={rejectAction.isPending}
              disabled={rejectReason.trim().length < 3}
              onClick={() => {
                if (!rejectTargetId) return;
                rejectAction.mutate(
                  { id: rejectTargetId, reason: rejectReason.trim() },
                  {
                    onSuccess: () => {
                      setRejectTargetId(null);
                      setRejectReason('');
                    },
                  },
                );
              }}
            >
              Confirm Rejection
            </Button>
          </>
        }
      >
        <label className="block space-y-1.5">
          <span className="text-xs font-medium text-fg-secondary">Rejection reason</span>
          <Textarea
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            placeholder="e.g., Manual mitigation already underway; avoid duplicate rollback."
          />
        </label>
      </Modal>

      <DryRunActionModal
        open={dryRunOpen}
        onClose={() => setDryRunOpen(false)}
        defaultIncidentId={incident.id}
        services={servicesQuery.data?.items ?? []}
      />
    </div>
  );
}
