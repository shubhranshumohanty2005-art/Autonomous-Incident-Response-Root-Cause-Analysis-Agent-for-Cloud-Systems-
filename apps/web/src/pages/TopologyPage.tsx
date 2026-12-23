import { useMemo, useState } from 'react';
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { AlertTriangle, Crosshair, Network } from 'lucide-react';
import { useIncidentDetailQuery, useIncidentsQuery, useTopologyQuery } from '@/api/queries';
import type { TopologyNode as ApiTopologyNode } from '@/api/types';
import { formatPercent } from '@/lib/format';
import { useUiStore } from '@/stores/uiStore';
import {
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  ErrorState,
  HealthPill,
  MockBanner,
  PageSkeleton,
  Select,
} from '@/components/ui';

type ServiceNodeData = ApiTopologyNode & {
  selectedNode?: boolean;
  isSuspectRootCause?: boolean;
} & Record<string, unknown>;

function ServiceNodeCard({ data }: NodeProps<Node<ServiceNodeData>>) {
  const ringClass = data.isSuspectRootCause
    ? 'border-warn shadow-[0_0_0_4px_rgba(245,158,11,0.28)]'
    : data.inBlastRadius
      ? 'border-sev-critical shadow-[0_0_0_3px_rgba(244,63,94,0.22)]'
      : 'border-border-strong';

  return (
    <div
      className={`min-w-[215px] rounded-xl bg-surface border-2 ${ringClass} p-3.5 shadow-lg transition-shadow`}
    >
      <Handle type="target" position={Position.Left} className="!bg-accent !w-2.5 !h-2.5" />
      <div className="flex items-center justify-between gap-2 mb-2">
        <span className="font-mono text-sm font-bold text-fg">{data.name}</span>
        <Badge tone="neutral" className="text-[10px] font-mono">
          {data.tier}
        </Badge>
      </div>
      <div className="flex items-center justify-between gap-1.5 flex-wrap mb-2">
        <HealthPill status={data.healthStatus} />
        {data.isSuspectRootCause ? (
          <Badge tone="warn" className="text-[10px]">
            <Crosshair className="h-3 w-3" aria-hidden="true" />
            Suspect Root
          </Badge>
        ) : (
          data.inBlastRadius && (
            <Badge tone="danger" className="text-[10px]">
              <AlertTriangle className="h-3 w-3" aria-hidden="true" />
              Blast Radius
            </Badge>
          )
        )}
      </div>
      <div className="grid grid-cols-2 gap-2 pt-2 border-t border-border text-[11px] font-mono text-fg-muted">
        <div>
          <span className="block text-[10px] uppercase">Err Rate</span>
          <span className="text-fg font-semibold">
            {data.errorRate !== undefined ? formatPercent(data.errorRate, 1) : '—'}
          </span>
        </div>
        <div>
          <span className="block text-[10px] uppercase">p95 Lat</span>
          <span className="text-fg font-semibold">
            {data.p95LatencyMs !== undefined ? `${data.p95LatencyMs}ms` : '—'}
          </span>
        </div>
      </div>
      <Handle type="source" position={Position.Right} className="!bg-accent !w-2.5 !h-2.5" />
    </div>
  );
}

const NODE_TYPES = { serviceNode: ServiceNodeCard };

const NODE_POSITIONS: Record<string, { x: number; y: number }> = {
  gateway: { x: 40, y: 150 },
  catalog: { x: 350, y: 40 },
  checkout: { x: 350, y: 250 },
  payment: { x: 660, y: 250 },
};

export function TopologyPage() {
  const [selectedIncidentId, setSelectedIncidentId] = useState<string>('');
  const [selectedServiceId, setSelectedServiceId] = useState<string>('checkout');
  const theme = useUiStore((s) => s.theme);

  const incidentsQuery = useIncidentsQuery({ limit: 20 });
  const topologyQuery = useTopologyQuery(selectedIncidentId || undefined);
  const activeIncidentId = topologyQuery.data?.activeIncidentId ?? (selectedIncidentId || '');
  const activeDetailQuery = useIncidentDetailQuery(activeIncidentId);

  const suspectService = useMemo(() => {
    const nodes = topologyQuery.data?.nodes ?? [];
    const topHyp = activeDetailQuery.data?.hypotheses?.[0];
    if (topHyp) {
      const culpritText = topHyp.culprit.toLowerCase();
      const matched = nodes.find((n) => culpritText.includes(n.name.toLowerCase()));
      if (matched) return matched.id;
    }
    const blastNodes = nodes.filter((n) => n.inBlastRadius);
    if (blastNodes.length === 0) return null;
    // Fallback: highest error rate inside blast radius
    return blastNodes.reduce((best, cur) =>
      (cur.errorRate ?? 0) > (best.errorRate ?? 0) ? cur : best,
    ).id;
  }, [topologyQuery.data?.nodes, activeDetailQuery.data?.hypotheses]);

  const flowNodes = useMemo<Node<ServiceNodeData>[]>(() => {
    const apiNodes = topologyQuery.data?.nodes ?? [];
    return apiNodes.map((n, index) => ({
      id: n.id,
      type: 'serviceNode',
      position: NODE_POSITIONS[n.name] ?? {
        x: 120 + (index % 3) * 280,
        y: 80 + Math.floor(index / 3) * 180,
      },
      data: {
        ...n,
        selectedNode: n.id === selectedServiceId,
        isSuspectRootCause: n.id === suspectService,
      },
    }));
  }, [topologyQuery.data?.nodes, selectedServiceId, suspectService]);

  const flowEdges = useMemo<Edge[]>(() => {
    const apiEdges = topologyQuery.data?.edges ?? [];
    return apiEdges.map((edge) => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      animated: edge.inBlastRadius,
      label: edge.rps !== undefined ? `${edge.rps} rps` : undefined,
      labelStyle: {
        fill: theme === 'dark' ? '#cbd5e1' : '#334155',
        fontSize: 11,
        fontFamily: 'JetBrains Mono, monospace',
      },
      labelBgStyle: {
        fill: theme === 'dark' ? '#0f1522' : '#ffffff',
        fillOpacity: 0.9,
      },
      style: {
        stroke: edge.inBlastRadius ? '#f43f5e' : theme === 'dark' ? '#475569' : '#94a3b8',
        strokeWidth: edge.inBlastRadius ? 3 : 2,
      },
      markerEnd: {
        type: MarkerType.ArrowClosed,
        color: edge.inBlastRadius ? '#f43f5e' : theme === 'dark' ? '#475569' : '#94a3b8',
      },
    }));
  }, [topologyQuery.data?.edges, theme]);

  if (topologyQuery.isLoading) return <PageSkeleton cards={2} />;
  if (topologyQuery.isError) {
    return (
      <ErrorState
        message={
          topologyQuery.error instanceof Error
            ? topologyQuery.error.message
            : 'Failed to load service topology.'
        }
        onRetry={() => void topologyQuery.refetch()}
      />
    );
  }

  const nodes = topologyQuery.data?.nodes ?? [];
  const edges = topologyQuery.data?.edges ?? [];
  const selectedNode = nodes.find((n) => n.id === selectedServiceId) ?? nodes[0] ?? null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-xl font-bold tracking-tight text-fg">Service Topology</h1>
            <MockBanner />
          </div>
          <p className="text-xs text-fg-muted mt-1">
            Dependency call graph with active incident blast-radius highlighting.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto">
          <div className="flex items-center gap-2 text-[11px]">
            <Badge tone="warn">
              <Crosshair className="h-3 w-3" aria-hidden="true" />
              Suspect Root Cause
            </Badge>
            <Badge tone="danger">
              <AlertTriangle className="h-3 w-3" aria-hidden="true" />
              Blast Radius
            </Badge>
          </div>
          <div className="w-full sm:w-72">
            <Select
              aria-label="Highlight blast radius for incident"
              value={selectedIncidentId}
              onChange={(e) => setSelectedIncidentId(e.target.value)}
            >
              <option value="">Active incident (auto)</option>
              {(incidentsQuery.data?.items ?? []).map((inc) => (
                <option key={inc.id} value={inc.id}>
                  {inc.id} — {inc.title.slice(0, 42)}
                </option>
              ))}
            </Select>
          </div>
        </div>
      </div>

      {nodes.length === 0 ? (
        <EmptyState
          icon={<Network className="h-5 w-5" aria-hidden="true" />}
          title="No services registered"
          description="Register monitored services or run the demo seed script to render the dependency graph."
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-5">
          <Card className="lg:col-span-3 overflow-hidden">
            <div className="h-[460px] w-full bg-surface-sunken" aria-label="Interactive service dependency graph">
              <ReactFlow
                nodes={flowNodes}
                edges={flowEdges}
                nodeTypes={NODE_TYPES}
                fitView
                fitViewOptions={{ padding: 0.2 }}
                onNodeClick={(_, node) => setSelectedServiceId(node.id)}
              >
                <Background color={theme === 'dark' ? '#1e293b' : '#cbd5e1'} gap={22} />
                <Controls showInteractive={false} />
              </ReactFlow>
            </div>
          </Card>

          <Card>
            <CardHeader>
              <div>
                <CardTitle>Selected Service</CardTitle>
                <CardDescription>Click any node to inspect metrics &amp; impact</CardDescription>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {selectedNode ? (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-base font-bold text-fg">
                      {selectedNode.name}
                    </span>
                    <HealthPill status={selectedNode.healthStatus} />
                  </div>
                  <div className="space-y-2 text-xs">
                    <div className="flex justify-between py-1.5 border-b border-border">
                      <span className="text-fg-muted">Tier</span>
                      <span className="font-mono font-medium text-fg">{selectedNode.tier}</span>
                    </div>
                    <div className="flex justify-between py-1.5 border-b border-border">
                      <span className="text-fg-muted">Blast Radius</span>
                      <span className={selectedNode.inBlastRadius ? 'text-danger font-semibold' : 'text-ok font-semibold'}>
                        {selectedNode.inBlastRadius ? 'Impacted' : 'Isolated'}
                      </span>
                    </div>
                    <div className="flex justify-between py-1.5 border-b border-border">
                      <span className="text-fg-muted">Open Incidents</span>
                      <span className="font-mono font-medium text-fg">
                        {selectedNode.openIncidents}
                      </span>
                    </div>
                    <div className="flex justify-between py-1.5 border-b border-border">
                      <span className="text-fg-muted">Error Rate</span>
                      <span className="font-mono font-medium text-fg">
                        {selectedNode.errorRate !== undefined
                          ? formatPercent(selectedNode.errorRate, 1)
                          : '—'}
                      </span>
                    </div>
                    <div className="flex justify-between py-1.5 border-b border-border">
                      <span className="text-fg-muted">p95 Latency</span>
                      <span className="font-mono font-medium text-fg">
                        {selectedNode.p95LatencyMs !== undefined
                          ? `${selectedNode.p95LatencyMs} ms`
                          : '—'}
                      </span>
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-fg-muted">
                      Downstream Dependencies
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {edges
                        .filter((e) => e.source === selectedNode.id)
                        .map((e) => (
                          <Badge
                            key={e.id}
                            tone={e.inBlastRadius ? 'danger' : 'neutral'}
                            className="font-mono"
                          >
                            → {e.target}
                          </Badge>
                        ))}
                      {edges.filter((e) => e.source === selectedNode.id).length === 0 && (
                        <span className="text-xs text-fg-muted">Leaf service (no downstream calls)</span>
                      )}
                    </div>
                  </div>
                </>
              ) : (
                <p className="text-xs text-fg-muted">Select a service node on the canvas.</p>
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
