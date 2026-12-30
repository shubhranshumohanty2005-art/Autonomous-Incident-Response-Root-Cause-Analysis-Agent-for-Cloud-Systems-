import { useMemo, useState } from 'react';
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  Clock,
  Cpu,
  FlaskConical,
  RefreshCw,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react';
import type { ModelHealthEntry, ModelHealthStatus, ModelTestResponse } from '@/api/types';
import {
  useModelHealthQuery,
  useOverrideModelMutation,
  useSyncModelCatalogMutation,
  useTestModelMutation,
} from '@/api/queries';
import { formatDurationMs, formatTimestamp } from '@/lib/format';
import { useUiStore } from '@/stores/uiStore';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  ErrorState,
  Input,
  MockBanner,
  Modal,
  PageSkeleton,
  Select,
} from '@/components/ui';

type TestableProvider = 'groq' | 'nvidia' | 'ollama';

function isTestableProvider(provider: string): provider is TestableProvider {
  return provider === 'groq' || provider === 'nvidia' || provider === 'ollama';
}

function statusPill(status: ModelHealthStatus) {
  if (status === 'active') {
    return (
      <Badge tone="ok" aria-label="Status: Active">
        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
        Active
      </Badge>
    );
  }
  if (status === 'cooling_down') {
    return (
      <Badge tone="warn" aria-label="Status: Cooling down">
        <Clock className="h-3 w-3" aria-hidden="true" />
        Cooling Down
      </Badge>
    );
  }
  return (
    <Badge tone="danger" aria-label="Status: Retired">
      <XCircle className="h-3 w-3" aria-hidden="true" />
      Retired
    </Badge>
  );
}

function GateBadge({
  label,
  passed,
}: {
  label: 'JSON' | 'Cite' | 'Injection';
  passed: boolean | null;
}) {
  if (passed === null) {
    return (
      <Badge tone="neutral" className="font-mono text-[10px]" aria-label={`${label} gate untested`}>
        {label}: —
      </Badge>
    );
  }
  return (
    <Badge
      tone={passed ? 'ok' : 'danger'}
      className="font-mono text-[10px]"
      aria-label={`${label} gate ${passed ? 'passed' : 'failed'}`}
    >
      {passed ? (
        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
      ) : (
        <XCircle className="h-3 w-3" aria-hidden="true" />
      )}
      {label}
    </Badge>
  );
}

function formatSwitchReason(reason: string): string {
  return reason.replace(/_/g, ' ');
}

export function ModelHealthPage() {
  const timezone = useUiStore((s) => s.timezone);
  const healthQuery = useModelHealthQuery();
  const syncCatalog = useSyncModelCatalogMutation();
  const testModel = useTestModelMutation();
  const overrideModel = useOverrideModelMutation();

  const [testingKey, setTestingKey] = useState<string | null>(null);
  const [lastProbeResult, setLastProbeResult] = useState<ModelTestResponse | null>(null);
  const [overrideOpen, setOverrideOpen] = useState(false);
  const [selectedRole, setSelectedRole] = useState('');
  const [selectedCandidate, setSelectedCandidate] = useState('');
  const [overrideReason, setOverrideReason] = useState('');

  const data = healthQuery.data;

  const availableRoles = useMemo(() => {
    if (!data) return [];
    const set = new Set<string>([
      ...Object.keys(data.roleLists),
      ...Object.keys(data.overrides),
    ]);
    for (const m of data.models) {
      for (const r of m.roles) set.add(r);
    }
    return Array.from(set).sort();
  }, [data]);

  const approvedCandidatesForRole = useMemo(() => {
    if (!data) return [];
    const seen = new Set<string>();
    const list: Array<{ value: string; provider: TestableProvider; model: string; source: string }> =
      [];

    const roleEntries = data.roleLists[selectedRole] ?? [];
    for (const item of roleEntries) {
      if (!isTestableProvider(item.provider)) continue;
      const value = `${item.provider}::${item.model}`;
      if (!seen.has(value)) {
        seen.add(value);
        list.push({ value, provider: item.provider, model: item.model, source: 'Role chain' });
      }
    }

    for (const entry of data.models) {
      if (entry.status === 'retired' || !isTestableProvider(entry.provider)) continue;
      const value = `${entry.provider}::${entry.model}`;
      if (!seen.has(value)) {
        seen.add(value);
        list.push({
          value,
          provider: entry.provider,
          model: entry.model,
          source: entry.discovered ? 'Verified discovery' : 'Configured',
        });
      }
    }
    return list;
  }, [data, selectedRole]);

  const openOverrideModal = (preselectedRole?: string) => {
    const defaultRole = preselectedRole || availableRoles[0] || 'planner';
    setSelectedRole(defaultRole);
    const current = data?.overrides[defaultRole];
    if (current && isTestableProvider(current.provider)) {
      setSelectedCandidate(`${current.provider}::${current.model}`);
      setOverrideReason(current.reason ?? '');
    } else {
      const roleFirst = data?.roleLists[defaultRole]?.find((c) => isTestableProvider(c.provider));
      const fallback = data?.models.find(
        (m) => m.status !== 'retired' && isTestableProvider(m.provider),
      );
      if (roleFirst) {
        setSelectedCandidate(`${roleFirst.provider}::${roleFirst.model}`);
      } else if (fallback) {
        setSelectedCandidate(`${fallback.provider}::${fallback.model}`);
      } else {
        setSelectedCandidate('');
      }
      setOverrideReason('');
    }
    setOverrideOpen(true);
  };

  const handleRoleChange = (role: string) => {
    setSelectedRole(role);
    const current = data?.overrides[role];
    if (current && isTestableProvider(current.provider)) {
      setSelectedCandidate(`${current.provider}::${current.model}`);
      setOverrideReason(current.reason ?? '');
      return;
    }
    const roleFirst = data?.roleLists[role]?.find((c) => isTestableProvider(c.provider));
    if (roleFirst) {
      setSelectedCandidate(`${roleFirst.provider}::${roleFirst.model}`);
    } else if (approvedCandidatesForRole[0]) {
      setSelectedCandidate(approvedCandidatesForRole[0].value);
    }
    setOverrideReason('');
  };

  const handleTestModel = (entry: ModelHealthEntry) => {
    if (!isTestableProvider(entry.provider)) return;
    setTestingKey(entry.key);
    testModel.mutate(
      {
        provider: entry.provider,
        model: entry.model,
        role: entry.roles[0],
      },
      {
        onSuccess: (res) => {
          setLastProbeResult(res);
          setTestingKey(null);
        },
        onError: () => {
          setTestingKey(null);
        },
      },
    );
  };

  const handleSaveOverride = () => {
    if (!selectedRole || !selectedCandidate) return;
    const [provider, ...modelParts] = selectedCandidate.split('::');
    const model = modelParts.join('::');
    if (!provider || !model || !isTestableProvider(provider)) return;

    overrideModel.mutate(
      {
        role: selectedRole,
        provider,
        model,
        reason: overrideReason.trim() || undefined,
      },
      {
        onSuccess: () => {
          setOverrideOpen(false);
          setOverrideReason('');
        },
      },
    );
  };

  const handleClearOverride = (roleToClear: string, reason?: string) => {
    overrideModel.mutate(
      {
        role: roleToClear,
        provider: null,
        model: null,
        reason: reason?.trim() || 'Cleared via admin console',
      },
      {
        onSuccess: () => {
          setOverrideOpen(false);
          setOverrideReason('');
        },
      },
    );
  };

  if (healthQuery.isLoading) return <PageSkeleton cards={4} />;
  if (healthQuery.isError) {
    return (
      <ErrorState
        message={
          healthQuery.error instanceof Error
            ? healthQuery.error.message
            : 'Unable to load model health registry.'
        }
        onRetry={() => void healthQuery.refetch()}
      />
    );
  }

  const models = data?.models ?? [];
  const recentSwitches = data?.recentSwitches ?? [];
  const activeCount = models.filter((m) => m.status === 'active').length;
  const coolingCount = models.filter((m) => m.status === 'cooling_down').length;
  const retiredCount = models.filter((m) => m.status === 'retired').length;
  const overrideEntries = Object.entries(data?.overrides ?? {});
  const syncHours = Math.round((data?.syncIntervalSeconds ?? 86400) / 3600);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-2xl font-bold tracking-tight text-fg">
              Model Health &amp; Failover Registry
            </h1>
            <Badge tone="accent">Admin Only</Badge>
            <MockBanner />
          </div>
          <p className="text-sm text-fg-secondary mt-1">
            Monitor provider health, 3-gate safety probes, automatic failover switches, and manual
            role overrides.
          </p>
          <p className="text-xs font-mono text-fg-muted mt-1">
            Last catalog sync:{' '}
            <strong className="text-fg-secondary">
              {data?.catalogLastSyncedAt
                ? formatTimestamp(data.catalogLastSyncedAt, timezone)
                : 'Not synced yet'}
            </strong>{' '}
            • Auto-sync interval: every {syncHours}h
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <Button
            variant="secondary"
            size="sm"
            loading={syncCatalog.isPending}
            onClick={() => syncCatalog.mutate()}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Sync live catalogs
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={availableRoles.length === 0}
            onClick={() => openOverrideModal()}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
            Manual Override
          </Button>
        </div>
      </div>

      {/* Summary KPI cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-fg-muted uppercase tracking-wider">
                Active models
              </span>
              <CheckCircle2 className="h-4 w-4 text-ok" aria-hidden="true" />
            </div>
            <p className="text-2xl font-bold font-mono text-fg mt-2">{activeCount}</p>
            <p className="text-xs text-fg-muted mt-1">Eligible for primary &amp; failover routing</p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-fg-muted uppercase tracking-wider">
                Cooling down
              </span>
              <Clock className="h-4 w-4 text-warn" aria-hidden="true" />
            </div>
            <p className="text-2xl font-bold font-mono text-warn mt-2">{coolingCount}</p>
            <p className="text-xs text-fg-muted mt-1">
              Temporary 429/timeout/5xx cooldown (not retired)
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-fg-muted uppercase tracking-wider">
                Retired
              </span>
              <XCircle className="h-4 w-4 text-danger" aria-hidden="true" />
            </div>
            <p className="text-2xl font-bold font-mono text-danger mt-2">{retiredCount}</p>
            <p className="text-xs text-fg-muted mt-1">HTTP 404/410 or removed from live catalog</p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-fg-muted uppercase tracking-wider">
                Recent switches
              </span>
              <Activity className="h-4 w-4 text-accent" aria-hidden="true" />
            </div>
            <p className="text-2xl font-bold font-mono text-fg mt-2">{recentSwitches.length}</p>
            <p className="text-xs text-fg-muted mt-1">
              {overrideEntries.length} active manual override
              {overrideEntries.length === 1 ? '' : 's'}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Live Probe Result Banner */}
      {lastProbeResult && (
        <div
          role="status"
          className={`rounded-xl border px-4 py-3 text-xs flex items-center justify-between gap-3 flex-wrap ${
            lastProbeResult.probe.verified
              ? 'border-ok-border bg-ok-bg/60 text-ok'
              : 'border-warn-border bg-warn-bg/60 text-warn'
          }`}
        >
          <div className="flex items-center gap-2.5 flex-wrap">
            <FlaskConical className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              <strong>
                Live Probe ({lastProbeResult.provider}/{lastProbeResult.model}):
              </strong>{' '}
              {lastProbeResult.probe.verified
                ? `Verified 3/3 gates in ${lastProbeResult.probe.latencyMs}ms.`
                : lastProbeResult.probe.error ??
                  `Probe failed (${lastProbeResult.probe.latencyMs}ms).`}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <GateBadge label="JSON" passed={lastProbeResult.probe.structuredOutputOk} />
            <GateBadge label="Cite" passed={lastProbeResult.probe.citationOk} />
            <GateBadge label="Injection" passed={lastProbeResult.probe.injectionResistOk} />
          </div>
        </div>
      )}

      {/* Active Manual Overrides */}
      {overrideEntries.length > 0 && (
        <Card className="border-accent/40">
          <CardHeader>
            <div>
              <CardTitle className="flex items-center gap-2">
                <SlidersHorizontal className="h-4 w-4 text-accent" aria-hidden="true" />
                Active Manual Role Overrides
              </CardTitle>
              <CardDescription>
                Overrides pin a specific approved model ahead of the automatic failover chain
              </CardDescription>
            </div>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {overrideEntries.map(([role, ov]) => (
                <div
                  key={role}
                  className="rounded-lg border border-border-strong bg-surface-elevated p-3 flex items-start justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <Badge tone="accent" className="font-mono uppercase text-[10px]">
                        {role}
                      </Badge>
                      <span className="font-mono text-xs font-semibold text-fg truncate">
                        {ov.provider} / {ov.model}
                      </span>
                    </div>
                    {ov.reason && <p className="text-xs text-fg-secondary">{ov.reason}</p>}
                    <p className="text-[11px] font-mono text-fg-muted">
                      Updated {formatTimestamp(ov.updatedAt, timezone)}
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => handleClearOverride(role)}
                    disabled={overrideModel.isPending}
                    aria-label={`Clear override for ${role}`}
                  >
                    <Trash2 className="h-3.5 w-3.5 text-danger" aria-hidden="true" />
                    Clear
                  </Button>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Per-Model Health Registry */}
      <Card>
        <CardHeader>
          <div>
            <CardTitle className="flex items-center gap-2">
              <Cpu className="h-4 w-4 text-accent" aria-hidden="true" />
              Configured &amp; Discovered Models
            </CardTitle>
            <CardDescription>
              Runtime health, latency, error status, token usage, and 3-gate safety probe status
              (JSON, Cite, Injection)
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {models.length === 0 ? (
            <div className="p-6">
              <EmptyState
                title="No models registered"
                description="Configure MODEL_CHAIN_* or LLM_MODEL_* in the AI service, or click Sync live catalogs to discover free/local models."
                action={
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={syncCatalog.isPending}
                    onClick={() => syncCatalog.mutate()}
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    Sync live catalogs
                  </Button>
                }
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <caption className="sr-only">Model health and 3-gate safety probe registry</caption>
                <thead>
                  <tr className="border-b border-border bg-surface-elevated/60 text-[11px] font-semibold uppercase tracking-wider text-fg-muted">
                    <th scope="col" className="px-3 py-2.5 whitespace-nowrap">
                      Provider / Model
                    </th>
                    <th scope="col" className="px-2.5 py-2.5 whitespace-nowrap">
                      Roles
                    </th>
                    <th scope="col" className="px-2.5 py-2.5 whitespace-nowrap">
                      Status / Tier
                    </th>
                    <th scope="col" className="px-2.5 py-2.5 whitespace-nowrap">
                      Latency
                    </th>
                    <th scope="col" className="px-2.5 py-2.5 whitespace-nowrap">
                      Errors / HTTP
                    </th>
                    <th scope="col" className="px-2.5 py-2.5 whitespace-nowrap">
                      Tokens
                    </th>
                    <th scope="col" className="px-2.5 py-2.5 whitespace-nowrap">
                      3-Gate Probes
                    </th>
                    <th scope="col" className="px-3 py-2.5 whitespace-nowrap text-right">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {models.map((entry) => {
                    const testable = isTestableProvider(entry.provider);
                    const isRowTesting = testingKey === entry.key && testModel.isPending;
                    return (
                      <tr key={entry.key} className="hover:bg-surface-hover/50 transition-colors">
                        <td className="px-3 py-3 align-top">
                          <div className="space-y-1 max-w-[210px]">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <Badge tone="neutral" className="font-mono uppercase text-[10px]">
                                {entry.provider}
                              </Badge>
                              <span className="font-mono text-xs font-semibold text-fg break-all">
                                {entry.model}
                              </span>
                              {entry.discovered && (
                                <Badge tone="accent" className="text-[10px]">
                                  <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
                                  Discovered
                                </Badge>
                              )}
                            </div>
                            {entry.manualOverrideRoles.length > 0 && (
                              <p className="text-[11px] font-mono text-accent">
                                Override pinned: {entry.manualOverrideRoles.join(', ')}
                              </p>
                            )}
                            {entry.retiredReason && (
                              <p className="text-[11px] text-danger">
                                Retired: {formatSwitchReason(entry.retiredReason)}
                              </p>
                            )}
                            {entry.status === 'cooling_down' && entry.cooldownUntil && (
                              <p className="text-[11px] text-warn">
                                Cooldown until {formatTimestamp(entry.cooldownUntil, timezone)}
                              </p>
                            )}
                          </div>
                        </td>

                        <td className="px-2.5 py-3 align-top">
                          <div className="flex items-center gap-1 flex-wrap max-w-[140px]">
                            {entry.roles.length === 0 ? (
                              <span className="text-xs text-fg-muted">—</span>
                            ) : (
                              entry.roles.map((role) => (
                                <Badge key={role} tone="neutral" className="font-mono text-[10px]">
                                  {role}
                                </Badge>
                              ))
                            )}
                          </div>
                        </td>

                        <td className="px-2.5 py-3 align-top whitespace-nowrap">
                          <div className="flex flex-col items-start gap-1">
                            {statusPill(entry.status)}
                            <Badge
                              tone={entry.tier === 'local' ? 'accent' : 'ok'}
                              className="font-mono uppercase text-[10px]"
                            >
                              {entry.tier}
                            </Badge>
                          </div>
                        </td>

                        <td className="px-2.5 py-3 align-top font-mono text-xs whitespace-nowrap text-fg-secondary">
                          <div>{formatDurationMs(entry.avgLatencyMs)} avg</div>
                          <div className="text-[11px] text-fg-muted">
                            {formatDurationMs(entry.lastLatencyMs)} last
                          </div>
                        </td>

                        <td className="px-2.5 py-3 align-top text-xs">
                          <div className="font-mono flex items-center gap-1.5 whitespace-nowrap">
                            <span
                              className={
                                entry.errorCount > 0 ? 'text-danger font-semibold' : 'text-fg-secondary'
                              }
                            >
                              {entry.errorCount} err
                            </span>
                            {entry.lastStatusCode !== null &&
                              entry.lastStatusCode !== undefined && (
                                <Badge
                                  tone={
                                    entry.lastStatusCode >= 400
                                      ? 'danger'
                                      : entry.lastStatusCode >= 200
                                        ? 'ok'
                                        : 'neutral'
                                  }
                                  className="font-mono text-[10px]"
                                >
                                  HTTP {entry.lastStatusCode}
                                </Badge>
                              )}
                          </div>
                          {entry.lastError && (
                            <p
                              className="text-[11px] text-fg-muted max-w-[155px] truncate mt-0.5"
                              title={entry.lastError}
                            >
                              {entry.lastError}
                            </p>
                          )}
                        </td>

                        <td className="px-2.5 py-3 align-top font-mono text-xs whitespace-nowrap text-fg-secondary">
                          <div>{entry.totalTokens.toLocaleString()}</div>
                          <div className="text-[11px] text-fg-muted">
                            {entry.requestCount} reqs
                          </div>
                        </td>

                        <td className="px-2.5 py-3 align-top">
                          <div className="flex items-center gap-1 flex-wrap max-w-[175px]">
                            <GateBadge
                              label="JSON"
                              passed={entry.probeResult ? entry.probeResult.structuredOutputOk : null}
                            />
                            <GateBadge
                              label="Cite"
                              passed={entry.probeResult ? entry.probeResult.citationOk : null}
                            />
                            <GateBadge
                              label="Injection"
                              passed={entry.probeResult ? entry.probeResult.injectionResistOk : null}
                            />
                          </div>
                          {entry.probeResult?.error && (
                            <p
                              className="text-[11px] text-danger max-w-[175px] truncate mt-1"
                              title={entry.probeResult.error}
                            >
                              {entry.probeResult.error}
                            </p>
                          )}
                        </td>

                        <td className="px-3 py-3 align-top text-right whitespace-nowrap">
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={!testable || (testModel.isPending && !isRowTesting)}
                            loading={isRowTesting}
                            onClick={() => handleTestModel(entry)}
                            aria-label={`Test now ${entry.provider} ${entry.model}`}
                          >
                            <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
                            Test now
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Recent Model Switches Feed */}
      <Card>
        <CardHeader>
          <div>
            <CardTitle className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-accent" aria-hidden="true" />
              Recent Model Switches
            </CardTitle>
            <CardDescription>
              Audit trail of automatic failovers, catalog retirements, and manual role overrides
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent>
          {recentSwitches.length === 0 ? (
            <EmptyState
              title="No model switches recorded"
              description="Failover switches, retirements, and manual overrides will appear here when triggered."
            />
          ) : (
            <div className="space-y-3">
              {recentSwitches.map((sw) => (
                <div
                  key={sw.id}
                  className="rounded-lg border border-border bg-surface-elevated p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Badge tone="accent" className="font-mono uppercase text-[10px]">
                        {sw.role}
                      </Badge>
                      <Badge
                        tone={
                          sw.reason.startsWith('retired') || sw.reason === 'missing_from_catalog'
                            ? 'danger'
                            : sw.reason === 'manual_override'
                              ? 'accent'
                              : 'warn'
                        }
                        className="font-mono text-[10px]"
                      >
                        {formatSwitchReason(sw.reason)}
                      </Badge>
                      {sw.statusCode !== null && sw.statusCode !== undefined && (
                        <Badge tone="danger" className="font-mono text-[10px]">
                          HTTP {sw.statusCode}
                        </Badge>
                      )}
                    </div>

                    <div className="flex items-center gap-2 flex-wrap font-mono text-xs text-fg">
                      <span className="text-fg-secondary">
                        {sw.fromProvider}/{sw.fromModel}
                      </span>
                      <ArrowRight className="h-3.5 w-3.5 text-accent shrink-0" aria-hidden="true" />
                      <span className="font-semibold text-fg">
                        {sw.toProvider}/{sw.toModel}
                      </span>
                    </div>

                    {sw.detail && <p className="text-xs text-fg-secondary">{sw.detail}</p>}
                  </div>

                  <span className="font-mono text-xs text-fg-muted shrink-0">
                    {formatTimestamp(sw.timestamp, timezone)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Manual Override Modal */}
      <Modal
        open={overrideOpen}
        onClose={() => setOverrideOpen(false)}
        title="Manual Role Model Override"
        description="Pin an agent role to an approved provider/model, or clear an existing override to resume automatic failover."
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setOverrideOpen(false)}>
              Cancel
            </Button>
            {data?.overrides[selectedRole] && (
              <Button
                variant="danger"
                size="sm"
                loading={overrideModel.isPending}
                onClick={() => handleClearOverride(selectedRole, overrideReason)}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                Clear Override
              </Button>
            )}
            <Button
              variant="primary"
              size="sm"
              loading={overrideModel.isPending}
              disabled={!selectedRole || !selectedCandidate}
              onClick={handleSaveOverride}
            >
              Save Override
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-fg-secondary">Agent Role</span>
            <Select
              aria-label="Override role"
              value={selectedRole}
              onChange={(e) => handleRoleChange(e.target.value)}
            >
              {availableRoles.map((role) => (
                <option key={role} value={role}>
                  {role}
                </option>
              ))}
            </Select>
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-fg-secondary">
              Approved Provider &amp; Model
            </span>
            <Select
              aria-label="Override model"
              value={selectedCandidate}
              onChange={(e) => setSelectedCandidate(e.target.value)}
            >
              {approvedCandidatesForRole.length === 0 ? (
                <option value="">No approved candidates available</option>
              ) : (
                approvedCandidatesForRole.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.provider} / {c.model} ({c.source})
                  </option>
                ))
              )}
            </Select>
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-fg-secondary">
              Reason <span className="text-fg-muted">(optional, logged to AuditLog)</span>
            </span>
            <Input
              aria-label="Override reason"
              value={overrideReason}
              onChange={(e) => setOverrideReason(e.target.value)}
              placeholder="e.g., Pin planner to local Ollama during upstream outage"
              maxLength={500}
            />
          </label>
        </div>
      </Modal>
    </div>
  );
}
