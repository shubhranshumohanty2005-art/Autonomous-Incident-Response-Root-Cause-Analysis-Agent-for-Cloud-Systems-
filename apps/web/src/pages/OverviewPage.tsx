import { Link, useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Clock,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useOverviewQuery, useServicesQuery } from '@/api/queries';
import { formatDurationMs, formatPercent, formatRelativeTime } from '@/lib/format';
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
  HealthPill,
  IncidentStatusPill,
  MockBanner,
  PageSkeleton,
  SeverityPill,
  VerdictPill,
} from '@/components/ui';
import { useUiStore } from '@/stores/uiStore';

export function OverviewPage() {
  const overview = useOverviewQuery();
  const services = useServicesQuery();
  const theme = useUiStore((s) => s.theme);
  const navigate = useNavigate();

  if (overview.isLoading || services.isLoading) {
    return <PageSkeleton cards={4} />;
  }

  if (overview.isError) {
    return (
      <ErrorState
        message={overview.error instanceof Error ? overview.error.message : 'Failed to load overview'}
        onRetry={() => void overview.refetch()}
      />
    );
  }

  const data = overview.data;
  if (!data) {
    return (
      <EmptyState
        title="No overview metrics yet"
        description="Connect OpsPilot to Prometheus and Alertmanager or run the demo chaos stack to populate live service telemetry."
      />
    );
  }

  const serviceList = services.data?.items ?? [];
  const healthCounts = [
    {
      name: 'Healthy',
      count: serviceList.filter((s) => s.healthStatus === 'healthy').length,
      color: theme === 'dark' ? '#34d399' : '#059669',
    },
    {
      name: 'Degraded',
      count: serviceList.filter((s) => s.healthStatus === 'degraded').length,
      color: theme === 'dark' ? '#fbbf24' : '#d97706',
    },
    {
      name: 'Down',
      count: serviceList.filter((s) => s.healthStatus === 'down').length,
      color: theme === 'dark' ? '#fb7185' : '#e11d48',
    },
  ];

  const axisColor = theme === 'dark' ? '#94a3b8' : '#475569';
  const gridColor = theme === 'dark' ? '#243047' : '#e2e8f0';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-xl font-bold tracking-tight text-fg">Operations Overview</h1>
            <MockBanner dataSource={data.dataSource} />
          </div>
          <p className="text-xs text-fg-muted mt-1">
            Real-time service health, active incident load, and measured response KPIs.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link to="/topology">
            <Button variant="secondary" size="sm">
              View Topology
            </Button>
          </Link>
          <Link to="/incidents">
            <Button variant="primary" size="sm">
              Open Incidents
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </Link>
        </div>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <Card>
          <CardContent className="p-5 space-y-2">
            <div className="flex items-center justify-between text-xs text-fg-muted">
              <span>Service Health</span>
              <Activity className="h-4 w-4 text-ok" aria-hidden="true" />
            </div>
            <p className="text-2xl font-bold font-mono text-fg">
              {data.healthyServices} / {data.totalServices}
            </p>
            <p className="text-[11px] text-fg-muted">
              {data.totalServices - data.healthyServices === 0
                ? 'All monitored services healthy'
                : `${data.totalServices - data.healthyServices} service(s) degraded or down`}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-5 space-y-2">
            <div className="flex items-center justify-between text-xs text-fg-muted">
              <span>Open Incidents</span>
              <AlertTriangle className="h-4 w-4 text-sev-critical" aria-hidden="true" />
            </div>
            <p className="text-2xl font-bold font-mono text-fg">{data.openIncidents}</p>
            <p className="text-[11px] text-fg-muted">
              {data.awaitingApprovals} pending remediation approval
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-5 space-y-2">
            <div className="flex items-center justify-between text-xs text-fg-muted">
              <span>Median Time to Diagnosis</span>
              <Clock className="h-4 w-4 text-accent" aria-hidden="true" />
            </div>
            <p className="text-2xl font-bold font-mono text-fg">
              {data.medianTimeToDiagnosisMs !== null
                ? formatDurationMs(data.medianTimeToDiagnosisMs)
                : 'No data yet'}
            </p>
            <p className="text-[11px] text-fg-muted">
              {data.dataSource === 'mock'
                ? '[MOCK] Not fabricated until live/eval runs complete'
                : 'Measured across completed investigations'}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-5 space-y-2">
            <div className="flex items-center justify-between text-xs text-fg-muted">
              <span>Alert Noise Reduction</span>
              <Sparkles className="h-4 w-4 text-warn" aria-hidden="true" />
            </div>
            <p className="text-2xl font-bold font-mono text-fg">
              {data.alertNoiseReduction !== null
                ? formatPercent(data.alertNoiseReduction, 0)
                : 'No data yet'}
            </p>
            <p className="text-[11px] text-fg-muted">
              {data.dataSource === 'mock'
                ? '[MOCK] Requires correlated Alertmanager stream'
                : 'Alerts grouped into deduplicated incidents'}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Main Content Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <Card className="lg:col-span-2">
          <CardHeader>
            <div>
              <CardTitle>Recent Incidents</CardTitle>
              <CardDescription>Click any row to inspect timeline, evidence, and hypotheses</CardDescription>
            </div>
            <Link to="/approvals">
              <Badge tone="warn">
                <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                {data.awaitingApprovals} awaiting approval
              </Badge>
            </Link>
          </CardHeader>
          <CardContent className="p-0">
            {data.recentIncidents.length === 0 ? (
              <div className="p-5">
                <EmptyState
                  title="No incidents recorded"
                  description="System telemetry has not triggered any incident correlation yet."
                />
              </div>
            ) : (
              <div className="divide-y divide-border">
                {data.recentIncidents.map((inc) => (
                  <button
                    key={inc.id}
                    type="button"
                    onClick={() => navigate(`/incidents/${inc.id}`)}
                    className="w-full px-5 py-3.5 text-left hover:bg-surface-hover transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-2 cursor-pointer"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <SeverityPill severity={inc.severity} />
                        <span className="font-mono text-[11px] text-fg-muted">{inc.id}</span>
                        {inc.verdict ? (
                          <VerdictPill verdict={inc.verdict} />
                        ) : (
                          inc.inconclusive && <Badge tone="warn">Inconclusive</Badge>
                        )}
                      </div>
                      <p className="text-sm font-medium text-fg truncate">{inc.title}</p>
                      <p className="text-xs text-fg-muted">
                        Services: <span className="font-mono text-fg-secondary">{inc.services.join(', ')}</span> •{' '}
                        {inc.alertCount} alerts • {formatRelativeTime(inc.startedAt)}
                      </p>
                    </div>
                    <div className="shrink-0 flex items-center gap-2">
                      <IncidentStatusPill status={inc.status} />
                    </div>
                  </button>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div>
              <CardTitle>Health Distribution</CardTitle>
              <CardDescription>Current status across {serviceList.length} services</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="h-44 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={healthCounts} margin={{ top: 8, right: 8, left: -24, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                  <XAxis dataKey="name" tick={{ fill: axisColor, fontSize: 11 }} axisLine={false} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fill: axisColor, fontSize: 11 }} axisLine={false} tickLine={false} />
                  <Tooltip
                    cursor={{ fill: 'rgba(148,163,184,0.1)' }}
                    contentStyle={{
                      backgroundColor: theme === 'dark' ? '#151d2e' : '#ffffff',
                      borderColor: theme === 'dark' ? '#334361' : '#d5dce6',
                      borderRadius: 8,
                      fontSize: 12,
                      color: theme === 'dark' ? '#f1f5f9' : '#0f172a',
                    }}
                  />
                  <Bar dataKey="count" radius={[6, 6, 0, 0]}>
                    {healthCounts.map((entry) => (
                      <Cell key={entry.name} fill={entry.color} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div className="space-y-2 pt-2 border-t border-border">
              {serviceList.map((svc) => (
                <div
                  key={svc.id}
                  className="flex items-center justify-between gap-2 text-xs py-1"
                >
                  <div className="min-w-0">
                    <span className="font-mono font-medium text-fg">{svc.name}</span>
                    <span className="ml-2 text-fg-muted">{svc.tier}</span>
                  </div>
                  <HealthPill status={svc.healthStatus} />
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
