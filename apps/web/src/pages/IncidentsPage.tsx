import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { RotateCcw, Search } from 'lucide-react';
import type { IncidentStatus, Severity } from '@opspilot/shared';
import type { Incident } from '@/api/types';
import { useIncidentsQuery, useServicesQuery } from '@/api/queries';
import { formatPercent, formatTimestamp } from '@/lib/format';
import { useUiStore } from '@/stores/uiStore';
import {
  Badge,
  Button,
  Card,
  CardContent,
  DataTable,
  ErrorState,
  IncidentStatusPill,
  Input,
  MockBanner,
  Select,
  SeverityPill,
  VerdictPill,
  type DataTableColumn,
} from '@/components/ui';

export function IncidentsPage() {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<IncidentStatus | ''>('');
  const [severity, setSeverity] = useState<Severity | ''>('');
  const [service, setService] = useState('');
  const [page, setPage] = useState(1);
  const timezone = useUiStore((s) => s.timezone);
  const navigate = useNavigate();

  const servicesQuery = useServicesQuery();
  const incidentsQuery = useIncidentsQuery({
    page,
    limit: 10,
    search: search || undefined,
    status: status || undefined,
    severity: severity || undefined,
    service: service || undefined,
  });

  const resetFilters = () => {
    setSearch('');
    setStatus('');
    setSeverity('');
    setService('');
    setPage(1);
  };

  const hasFilters = Boolean(search || status || severity || service);

  const columns: DataTableColumn<Incident>[] = [
    {
      key: 'severity',
      header: 'Severity',
      render: (inc) => <SeverityPill severity={inc.severity} />,
    },
    {
      key: 'title',
      header: 'Incident',
      render: (inc) => (
        <div className="min-w-[180px] max-w-xs space-y-0.5">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-medium text-fg truncate">{inc.title}</span>
            {inc.verdict ? (
              <VerdictPill verdict={inc.verdict} />
            ) : (
              inc.inconclusive && <Badge tone="warn">Inconclusive</Badge>
            )}
          </div>
          <p className="font-mono text-[11px] text-fg-muted">{inc.id}</p>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (inc) => <IncidentStatusPill status={inc.status} />,
    },
    {
      key: 'services',
      header: 'Services',
      render: (inc) => (
        <div className="flex flex-wrap gap-1">
          {inc.services.map((svc) => (
            <Badge key={svc} tone="neutral" className="font-mono text-[10px]">
              {svc}
            </Badge>
          ))}
        </div>
      ),
    },
    {
      key: 'alerts',
      header: 'Alerts',
      render: (inc) => <span className="font-mono text-xs text-fg-secondary">{inc.alertCount}</span>,
    },
    {
      key: 'confidence',
      header: 'Confidence',
      render: (inc) => (
        <span className="font-mono text-xs text-fg-secondary">
          {inc.confidence !== null && inc.confidence !== undefined
            ? formatPercent(inc.confidence, 0)
            : '—'}
        </span>
      ),
    },
    {
      key: 'startedAt',
      header: 'Started',
      render: (inc) => (
        <span
          className="font-mono text-xs text-fg-muted whitespace-nowrap"
          title={`Displayed in ${timezone}`}
        >
          {formatTimestamp(inc.startedAt, timezone)}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-xl font-bold tracking-tight text-fg">Incidents</h1>
            <MockBanner />
          </div>
          <p className="text-xs text-fg-muted mt-1">
            Correlated incidents grouped from Alertmanager alerts, logs, and anomaly detectors.
          </p>
        </div>
      </div>

      <Card>
        <CardContent className="p-4 flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[200px]">
            <Search
              className="h-4 w-4 text-fg-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <Input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search ID, title, service, or root cause..."
              aria-label="Search incidents"
              className="pl-9"
            />
          </div>

          <Select
            value={severity}
            onChange={(e) => {
              setSeverity(e.target.value as Severity | '');
              setPage(1);
            }}
            aria-label="Filter by severity"
            className="w-36"
          >
            <option value="">All severities</option>
            <option value="critical">Critical</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
            <option value="info">Info</option>
          </Select>

          <Select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value as IncidentStatus | '');
              setPage(1);
            }}
            aria-label="Filter by status"
            className="w-44"
          >
            <option value="">All statuses</option>
            <option value="open">Open</option>
            <option value="investigating">Investigating</option>
            <option value="awaiting_approval">Awaiting Approval</option>
            <option value="mitigated">Mitigated</option>
            <option value="resolved">Resolved</option>
          </Select>

          <Select
            value={service}
            onChange={(e) => {
              setService(e.target.value);
              setPage(1);
            }}
            aria-label="Filter by service"
            className="w-40"
          >
            <option value="">All services</option>
            {(servicesQuery.data?.items ?? []).map((svc) => (
              <option key={svc.id} value={svc.name}>
                {svc.name}
              </option>
            ))}
          </Select>

          {hasFilters && (
            <Button variant="ghost" size="sm" onClick={resetFilters}>
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Reset
            </Button>
          )}
        </CardContent>
      </Card>

      {incidentsQuery.isError ? (
        <ErrorState
          message={
            incidentsQuery.error instanceof Error
              ? incidentsQuery.error.message
              : 'Unable to load incidents.'
          }
          onRetry={() => void incidentsQuery.refetch()}
        />
      ) : (
        <Card className="overflow-hidden">
          <DataTable
            columns={columns}
            data={incidentsQuery.data?.items ?? []}
            rowKey={(inc) => inc.id}
            loading={incidentsQuery.isLoading}
            onRowClick={(inc) => navigate(`/incidents/${inc.id}`)}
            page={incidentsQuery.data?.page}
            totalPages={incidentsQuery.data?.totalPages}
            total={incidentsQuery.data?.total}
            onPageChange={setPage}
            caption="Incidents table"
            emptyTitle="No incidents match your filters"
            emptyDescription="Clear active filters to see all correlated incidents."
          />
        </Card>
      )}
    </div>
  );
}
