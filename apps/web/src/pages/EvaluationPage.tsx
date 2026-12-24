import { useState } from 'react';
import { FlaskConical, Play } from 'lucide-react';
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
import type { EvalRun } from '@opspilot/shared';
import { useEvalRunsQuery, useTriggerEvalRunMutation } from '@/api/queries';
import { formatDurationMs, formatPercent, formatTimestamp } from '@/lib/format';
import { hasRequiredRole } from '@/lib/severity';
import { useAuthStore } from '@/stores/authStore';
import { useUiStore } from '@/stores/uiStore';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  DataTable,
  EmptyState,
  ErrorState,
  Input,
  MockBanner,
  Modal,
  PageSkeleton,
  Select,
  type DataTableColumn,
} from '@/components/ui';

export function EvaluationPage() {
  const runsQuery = useEvalRunsQuery();
  const triggerMutation = useTriggerEvalRunMutation();
  const user = useAuthStore((s) => s.user);
  const theme = useUiStore((s) => s.theme);
  const timezone = useUiStore((s) => s.timezone);

  const [modalOpen, setModalOpen] = useState(false);
  const [label, setLabel] = useState('');
  const [provider, setProvider] = useState<EvalRun['config']['provider']>('recorded');
  const [mode, setMode] = useState<'multi_agent' | 'single_agent'>('multi_agent');
  const [ragEnabled, setRagEnabled] = useState(true);

  const canTrigger = hasRequiredRole(user?.role, 'operator');

  if (runsQuery.isLoading) return <PageSkeleton cards={2} />;
  if (runsQuery.isError) {
    return (
      <ErrorState
        message={
          runsQuery.error instanceof Error
            ? runsQuery.error.message
            : 'Failed to load evaluation runs.'
        }
        onRetry={() => void runsQuery.refetch()}
      />
    );
  }

  const runs = runsQuery.data?.items ?? [];
  const hasActiveRuns = runs.some((r) => r.status === 'queued' || r.status === 'running');
  const completedRuns = runs.filter((r) => r.status === 'completed');

  const avgMetric = (subset: EvalRun[], getter: (r: EvalRun) => number): number => {
    if (subset.length === 0) return 0;
    return Math.round((subset.reduce((sum, r) => sum + getter(r), 0) / subset.length) * 100);
  };

  // Real ablation breakdowns derived strictly from completed runs (never fabricated!)
  const providerAblation = (['ollama', 'groq', 'nvidia', 'routed', 'recorded'] as const)
    .map((provider) => {
      const subset = completedRuns.filter((r) => r.config.provider === provider);
      if (subset.length === 0) return null;
      return {
        label: provider.toUpperCase(),
        Top1: avgMetric(subset, (r) => r.metrics.top1Accuracy),
        Top3: avgMetric(subset, (r) => r.metrics.top3Accuracy),
        CitationValid: avgMetric(subset, (r) => r.metrics.citationValidity),
        runs: subset.length,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  const modeAndRagAblation = [
    {
      label: 'Multi-Agent',
      subset: completedRuns.filter((r) => r.config.mode === 'multi_agent'),
    },
    {
      label: 'Single-Agent',
      subset: completedRuns.filter((r) => r.config.mode === 'single_agent'),
    },
    {
      label: 'RAG ON',
      subset: completedRuns.filter((r) => r.config.ragEnabled),
    },
    {
      label: 'RAG OFF',
      subset: completedRuns.filter((r) => !r.config.ragEnabled),
    },
  ]
    .filter((g) => g.subset.length > 0)
    .map((g) => ({
      label: g.label,
      Top1: avgMetric(g.subset, (r) => r.metrics.top1Accuracy),
      Top3: avgMetric(g.subset, (r) => r.metrics.top3Accuracy),
      CitationValid: avgMetric(g.subset, (r) => r.metrics.citationValidity),
    }));

  const chartData = completedRuns.map((r) => ({
    name: r.label.slice(0, 18),
    Top1: Math.round(r.metrics.top1Accuracy * 100),
    Top3: Math.round(r.metrics.top3Accuracy * 100),
    CitationValid: Math.round(r.metrics.citationValidity * 100),
  }));

  const axisColor = theme === 'dark' ? '#94a3b8' : '#475569';
  const gridColor = theme === 'dark' ? '#243047' : '#e2e8f0';

  const columns: DataTableColumn<EvalRun>[] = [
    {
      key: 'label',
      header: 'Benchmark Run',
      render: (run) => (
        <div className="space-y-0.5">
          <p className="font-medium text-fg">{run.label}</p>
          <p className="font-mono text-[11px] text-fg-muted">
            {run.config.mode} • RAG {run.config.ragEnabled ? 'ON' : 'OFF'} •{' '}
            {run.config.provider}
          </p>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (run) => (
        <Badge
          tone={
            run.status === 'completed'
              ? 'ok'
              : run.status === 'running'
                ? 'accent'
                : run.status === 'failed'
                  ? 'danger'
                  : 'warn'
          }
          className="uppercase"
        >
          {run.status}
        </Badge>
      ),
    },
    {
      key: 'top1',
      header: 'Top-1 Acc',
      render: (run) => (
        <span className="font-mono text-xs">
          {run.status === 'completed' ? formatPercent(run.metrics.top1Accuracy, 1) : 'Pending'}
        </span>
      ),
    },
    {
      key: 'top3',
      header: 'Top-3 Acc',
      render: (run) => (
        <span className="font-mono text-xs">
          {run.status === 'completed' ? formatPercent(run.metrics.top3Accuracy, 1) : 'Pending'}
        </span>
      ),
    },
    {
      key: 'citations',
      header: 'Citation Validity',
      render: (run) => (
        <span className="font-mono text-xs">
          {run.status === 'completed' ? formatPercent(run.metrics.citationValidity, 1) : 'Pending'}
        </span>
      ),
    },
    {
      key: 'mttd',
      header: 'Median Diag',
      render: (run) => (
        <span className="font-mono text-xs text-fg-muted">
          {run.status === 'completed' ? formatDurationMs(run.metrics.medianDiagnosisMs) : '—'}
        </span>
      ),
    },
    {
      key: 'startedAt',
      header: `Started (${timezone})`,
      render: (run) => (
        <span className="font-mono text-xs text-fg-muted whitespace-nowrap">
          {formatTimestamp(run.startedAt, timezone)}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-xl font-bold tracking-tight text-fg">Evaluation Harness</h1>
            <MockBanner />
            {hasActiveRuns && (
              <Badge tone="accent" className="font-mono">
                Live polling active
              </Badge>
            )}
          </div>
          <p className="text-xs text-fg-muted mt-1">
            Measured root-cause accuracy, citation validity, latency, and token budgets. Only
            completed benchmark runs report metrics.
          </p>
        </div>

        <Button
          variant="primary"
          size="sm"
          disabled={!canTrigger}
          title={!canTrigger ? 'Requires operator or admin role' : undefined}
          onClick={() => setModalOpen(true)}
        >
          <Play className="h-3.5 w-3.5" aria-hidden="true" />
          Queue Evaluation Run
        </Button>
      </div>

      {/* Honest disclaimer */}
      <div
        role="note"
        className="rounded-lg border border-border-strong bg-surface-elevated px-4 py-3 text-xs text-fg-secondary flex items-start gap-2.5"
      >
        <FlaskConical className="h-4 w-4 text-accent shrink-0 mt-0.5" aria-hidden="true" />
        <span>
          <strong>Data integrity policy:</strong> OpsPilot never fabricates benchmark accuracy.
          Metrics display as <em>Pending</em> until an automated replay finishes against labeled
          incident scenarios.
        </span>
      </div>

      <Card>
        <CardHeader>
          <div>
            <CardTitle>Run Comparison (%)</CardTitle>
            <CardDescription>Top-1 vs Top-3 accuracy and citation validity</CardDescription>
          </div>
        </CardHeader>
        <CardContent>
          {completedRuns.length === 0 ? (
            <EmptyState
              icon={<FlaskConical className="h-5 w-5" aria-hidden="true" />}
              title="No completed benchmark runs yet"
              description="Comparison charts will populate once at least one evaluation replay completes against the chaos scenario suite. Queued mock fixtures intentionally report zero fabricated scores."
            />
          ) : (
            <div className="space-y-6">
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData} margin={{ top: 8, right: 16, left: -12, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                    <XAxis dataKey="name" tick={{ fill: axisColor, fontSize: 11 }} />
                    <YAxis domain={[0, 100]} tick={{ fill: axisColor, fontSize: 11 }} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: theme === 'dark' ? '#151d2e' : '#ffffff',
                        borderColor: theme === 'dark' ? '#334361' : '#d5dce6',
                        borderRadius: 8,
                        fontSize: 12,
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar
                      dataKey="Top1"
                      fill={theme === 'dark' ? '#38bdf8' : '#0284c7'}
                      radius={[4, 4, 0, 0]}
                    />
                    <Bar
                      dataKey="Top3"
                      fill={theme === 'dark' ? '#34d399' : '#059669'}
                      radius={[4, 4, 0, 0]}
                    />
                    <Bar
                      dataKey="CitationValid"
                      fill={theme === 'dark' ? '#fbbf24' : '#d97706'}
                      radius={[4, 4, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>

              {(providerAblation.length > 0 || modeAndRagAblation.length > 0) && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 pt-4 border-t border-border">
                  {providerAblation.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-xs font-semibold text-fg">
                        Provider Ablation (Ollama vs Groq vs NVIDIA)
                      </p>
                      <div className="h-52 w-full">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart
                            data={providerAblation}
                            margin={{ top: 6, right: 12, left: -14, bottom: 0 }}
                          >
                            <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                            <XAxis dataKey="label" tick={{ fill: axisColor, fontSize: 10 }} />
                            <YAxis domain={[0, 100]} tick={{ fill: axisColor, fontSize: 10 }} />
                            <Tooltip
                              contentStyle={{
                                backgroundColor: theme === 'dark' ? '#151d2e' : '#ffffff',
                                borderColor: theme === 'dark' ? '#334361' : '#d5dce6',
                                borderRadius: 8,
                                fontSize: 12,
                              }}
                            />
                            <Legend wrapperStyle={{ fontSize: 10 }} />
                            <Bar dataKey="Top1" fill={theme === 'dark' ? '#38bdf8' : '#0284c7'} radius={[3, 3, 0, 0]} />
                            <Bar dataKey="Top3" fill={theme === 'dark' ? '#34d399' : '#059669'} radius={[3, 3, 0, 0]} />
                            <Bar dataKey="CitationValid" fill={theme === 'dark' ? '#fbbf24' : '#d97706'} radius={[3, 3, 0, 0]} />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    </div>
                  )}

                  {modeAndRagAblation.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-xs font-semibold text-fg">
                        Architecture &amp; RAG Ablation (Single vs Multi, RAG On/Off)
                      </p>
                      <div className="h-52 w-full">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart
                            data={modeAndRagAblation}
                            margin={{ top: 6, right: 12, left: -14, bottom: 0 }}
                          >
                            <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                            <XAxis dataKey="label" tick={{ fill: axisColor, fontSize: 10 }} />
                            <YAxis domain={[0, 100]} tick={{ fill: axisColor, fontSize: 10 }} />
                            <Tooltip
                              contentStyle={{
                                backgroundColor: theme === 'dark' ? '#151d2e' : '#ffffff',
                                borderColor: theme === 'dark' ? '#334361' : '#d5dce6',
                                borderRadius: 8,
                                fontSize: 12,
                              }}
                            />
                            <Legend wrapperStyle={{ fontSize: 10 }} />
                            <Bar dataKey="Top1" fill={theme === 'dark' ? '#38bdf8' : '#0284c7'} radius={[3, 3, 0, 0]} />
                            <Bar dataKey="Top3" fill={theme === 'dark' ? '#34d399' : '#059669'} radius={[3, 3, 0, 0]} />
                            <Bar dataKey="CitationValid" fill={theme === 'dark' ? '#fbbf24' : '#d97706'} radius={[3, 3, 0, 0]} />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="overflow-hidden">
        <CardHeader>
          <CardTitle>Evaluation Runs ({runs.length})</CardTitle>
        </CardHeader>
        <DataTable
          columns={columns}
          data={runs}
          rowKey={(r) => r.id}
          caption="Evaluation benchmark runs"
          emptyTitle="No evaluation runs queued"
          emptyDescription="Trigger a recorded replay run to benchmark multi-agent vs single-agent performance."
        />
      </Card>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Queue Evaluation Run"
        description="Runs against recorded offline fixtures with zero external secret exposure."
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={triggerMutation.isPending}
              disabled={!label.trim()}
              onClick={() => {
                triggerMutation.mutate(
                  { label: label.trim(), provider, mode, ragEnabled },
                  {
                    onSuccess: () => {
                      setLabel('');
                      setModalOpen(false);
                    },
                  },
                );
              }}
            >
              Queue Run
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-fg-secondary">Run label</span>
            <Input
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="e.g., Multi-Agent RAG Replay"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-fg-secondary">Model provider</span>
            <Select
              aria-label="Evaluation provider"
              value={provider}
              onChange={(e) => setProvider(e.target.value as EvalRun['config']['provider'])}
            >
              <option value="recorded">recorded (offline replay)</option>
              <option value="ollama">ollama (local)</option>
              <option value="groq">groq (cloud opt-in)</option>
              <option value="nvidia">nvidia (cloud opt-in)</option>
              <option value="routed">routed (multi-provider)</option>
            </Select>
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-fg-secondary">Agent mode</span>
            <Select
              value={mode}
              onChange={(e) => setMode(e.target.value as 'multi_agent' | 'single_agent')}
            >
              <option value="multi_agent">Multi-agent (parallel lanes + critic)</option>
              <option value="single_agent">Single-agent baseline</option>
            </Select>
          </label>
          <label className="flex items-center gap-2 text-xs text-fg-secondary cursor-pointer">
            <input
              type="checkbox"
              checked={ragEnabled}
              onChange={(e) => setRagEnabled(e.target.checked)}
              className="h-4 w-4 accent-accent"
            />
            Enable RAG runbook retrieval
          </label>
        </div>
      </Modal>
    </div>
  );
}
