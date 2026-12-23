import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  Bot,
  CheckCircle2,
  Clock,
  Cpu,
  FileText,
  GitCompare,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Terminal,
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
import {
  useApproveActionMutation,
  useIncidentDetailQuery,
  useIncidentTimelineQuery,
  useReinvestigateMutation,
  useRejectActionMutation,
  useResolveIncidentMutation,
} from '@/api/queries';
import { formatDurationMs, formatPercent, formatTimestamp } from '@/lib/format';
import { hasRequiredRole, requiredRoleForRisk } from '@/lib/severity';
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
  MockBanner,
  Modal,
  PageSkeleton,
  RiskPill,
  SeverityPill,
  Textarea,
} from '@/components/ui';

const SCORE_LABELS: Array<{ key: keyof {
  anomalyStrength: number;
  onsetOrder: number;
  graphPosition: number;
  deployProximity: number;
  logNovelty: number;
  similarIncident: number;
}; label: string }> = [
  { key: 'anomalyStrength', label: 'Anomaly' },
  { key: 'onsetOrder', label: 'Onset' },
  { key: 'graphPosition', label: 'Graph Pos' },
  { key: 'deployProximity', label: 'Deploy Prox' },
  { key: 'logNovelty', label: 'Log Novelty' },
  { key: 'similarIncident', label: 'Similar Inc' },
];

export function IncidentDetailPage() {
  const { id = '' } = useParams();
  const user = useAuthStore((s) => s.user);
  const theme = useUiStore((s) => s.theme);
  const timezone = useUiStore((s) => s.timezone);
  const killSwitchActive = useUiStore((s) => s.killSwitchActive);

  const detailQuery = useIncidentDetailQuery(id);
  const timelineQuery = useIncidentTimelineQuery(id);
  const reinvestigate = useReinvestigateMutation(id);
  const resolveMutation = useResolveIncidentMutation(id);
  const approveAction = useApproveActionMutation();
  const rejectAction = useRejectActionMutation();

  const [resolveOpen, setResolveOpen] = useState(false);
  const [resolutionText, setResolutionText] = useState('');
  const [rejectTargetId, setRejectTargetId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [selectedHypothesisId, setSelectedHypothesisId] = useState<string | null>(null);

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
  const canOperate = hasRequiredRole(user?.role, 'operator');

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
              {incident.inconclusive && (
                <Badge tone="warn">
                  <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                  Inconclusive Verdict
                </Badge>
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
                Alerts: <strong className="font-mono text-fg-secondary">{incident.alertCount}</strong>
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
              title={!canOperate ? 'Requires operator or admin role' : undefined}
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
                title={!canOperate ? 'Requires operator or admin role' : undefined}
                onClick={() => setResolveOpen(true)}
              >
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                Resolve Incident
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* Parallel Agent Lanes */}
      <Card>
        <CardHeader>
          <div>
            <CardTitle className="flex items-center gap-2">
              <Bot className="h-4 w-4 text-accent" aria-hidden="true" />
              Parallel Investigation Lanes
            </CardTitle>
            <CardDescription>
              Live agent status, provider/model routing, token consumption, and latency
            </CardDescription>
          </div>
          <div className="flex items-center gap-3 text-xs font-mono text-fg-muted">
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
              {agentSteps.map((step) => (
                <div
                  key={step.id}
                  className="rounded-lg border border-border bg-surface-elevated p-3.5 space-y-2 flex flex-col justify-between"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold uppercase text-fg">
                        {step.agent}
                      </span>
                      <Badge
                        tone={
                          step.status === 'succeeded'
                            ? 'ok'
                            : step.status === 'failed' || step.status === 'timed_out'
                              ? 'danger'
                              : step.status === 'running'
                                ? 'accent'
                                : 'neutral'
                        }
                      >
                        {step.status}
                      </Badge>
                    </div>
                    <p className="text-[11px] font-mono text-fg-muted truncate">
                      {step.provider} / {step.model}
                    </p>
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
              ))}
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
                Weighted root-cause ranking grounded in verified evidence IDs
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
                  <button
                    key={hyp.id}
                    type="button"
                    onClick={() => setSelectedHypothesisId(hyp.id)}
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
                        <Badge key={evId} tone="accent" className="font-mono text-[10px]">
                          +{evId}
                        </Badge>
                      ))}
                      {hyp.counterEvidenceIds.map((evId) => (
                        <Badge key={evId} tone="danger" className="font-mono text-[10px]">
                          −{evId}
                        </Badge>
                      ))}
                    </div>
                  </button>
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
                    <Bar dataKey="H1" fill={theme === 'dark' ? '#38bdf8' : '#0284c7'} radius={[0, 4, 4, 0]} />
                    {hypotheses[1] && (
                      <Bar dataKey="H2" fill={theme === 'dark' ? '#fbbf24' : '#d97706'} radius={[0, 4, 4, 0]} />
                    )}
                    {hypotheses[2] && (
                      <Bar dataKey="H3" fill={theme === 'dark' ? '#94a3b8' : '#64748b'} radius={[0, 4, 4, 0]} />
                    )}
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Remediation Action Cards */}
      <Card>
        <CardHeader>
          <div>
            <CardTitle className="flex items-center gap-2">
              <GitCompare className="h-4 w-4 text-accent" aria-hidden="true" />
              Proposed Remediation Actions
            </CardTitle>
            <CardDescription>
              Allow-listed actions only (restart, rollback, scale, feature_flag) with dry-run diff
              and rollback plan
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {actions.length === 0 ? (
            <EmptyState
              title="No remediation actions proposed"
              description="OpsPilot will only propose allow-listed actions when confidence and safety thresholds are met."
            />
          ) : (
            actions.map((action) => {
              const reqRole = requiredRoleForRisk(action.risk);
              const allowed = hasRequiredRole(user?.role, reqRole);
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
                      </div>
                      <p className="text-xs text-fg-secondary">
                        Requested by <span className="font-mono">{action.requestedBy}</span> •
                        Requires <span className="font-mono font-semibold text-fg">{reqRole}</span>{' '}
                        approval
                      </p>
                    </div>

                    {action.status === 'pending' && (
                      <div className="flex items-center gap-2">
                        <Button
                          variant="danger"
                          size="sm"
                          disabled={!allowed}
                          onClick={() => setRejectTargetId(action.id)}
                        >
                          Reject
                        </Button>
                        <Button
                          variant="primary"
                          size="sm"
                          disabled={!allowed || killSwitchActive}
                          loading={approveAction.isPending}
                          title={
                            killSwitchActive
                              ? 'Global kill switch is active'
                              : !allowed
                                ? `Requires ${reqRole} role`
                                : undefined
                          }
                          onClick={() => approveAction.mutate(action.id)}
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
              <CardDescription>Source queries, excerpts, and chunk references</CardDescription>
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
                as plain text only and cannot trigger tool calls or remediation actions.
              </span>
            </div>

            {evidence.length === 0 ? (
              <EmptyState
                title="No evidence attached"
                description="Evidence items collected during investigation appear here with immutable source links."
              />
            ) : (
              evidence.map((ev) => (
                <div
                  key={ev.id}
                  className="rounded-lg border border-border bg-surface-sunken p-3.5 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2">
                      <Badge tone="accent" className="uppercase font-mono text-[10px]">
                        {ev.type}
                      </Badge>
                      <span className="font-mono text-xs font-semibold text-fg">{ev.id}</span>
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
              ))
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
    </div>
  );
}
