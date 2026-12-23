import { ArrowDown, ArrowLeftRight, ArrowRight, ShieldAlert } from 'lucide-react';
import { Reveal, SectionHeading } from './LandingMotion';

interface DiagramNode {
  id: string;
  label: string;
  sublabel: string;
  plane: 'observability' | 'control' | 'ai' | 'execution';
}

const OBSERVABILITY_NODES: readonly DiagramNode[] = [
  { id: 'services', label: 'Demo / Services', sublabel: 'Cloud microservices', plane: 'observability' },
  { id: 'otel', label: 'OTel Collector', sublabel: 'OTLP traces, logs, metrics', plane: 'observability' },
  { id: 'backends', label: 'Prom / Loki / Tempo', sublabel: 'Time-series, logs, traces', plane: 'observability' },
];

const EXECUTION_NODES: readonly DiagramNode[] = [
  { id: 'approval', label: 'Human Approval (TOTP)', sublabel: '5m actionHash · 4-eyes', plane: 'execution' },
  { id: 'executor', label: 'Isolated Executor', sublabel: 'apps/executor allowlist', plane: 'execution' },
  { id: 'runtime', label: 'Runtime', sublabel: 'Scoped remediation target', plane: 'execution' },
];

const PLANE_STYLES: Record<DiagramNode['plane'], string> = {
  observability: 'border-border-strong bg-surface-elevated',
  control: 'border-accent/45 bg-surface-elevated',
  ai: 'border-accent/45 bg-accent-soft',
  execution: 'border-ok-border bg-ok-bg/70',
};

export function ArchitectureSection() {
  return (
    <section
      id="architecture"
      aria-labelledby="architecture-heading"
      className="border-b border-border/80 py-16 sm:py-20"
    >
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <Reveal>
          <SectionHeading
            id="architecture-heading"
            eyebrow="System Architecture"
            title="Clear trust boundaries from telemetry to runtime"
            description="Investigation and remediation are separated across distinct processes so AI reasoning never holds direct runtime credentials."
          />
        </Reveal>

        {/* Accessible linear summary for screen readers */}
        <ol className="sr-only">
          <li>Demo and Services emit telemetry to OTel Collector</li>
          <li>OTel Collector forwards signals to Prometheus, Loki, and Tempo</li>
          <li>API and BullMQ ingest alerts and dispatch tenant-scoped jobs</li>
          <li>LangGraph AI queries Qdrant hybrid RAG and Ollama, Groq, or NVIDIA models</li>
          <li>Proposed actions pause at Human Approval with RFC 6238 TOTP and actionHash</li>
          <li>Approved jobs move to the isolated apps/executor service</li>
          <li>Isolated Executor applies allowlisted changes to the target Runtime</li>
        </ol>

        <Reveal delay={0.08} className="mt-10">
          <div className="rounded-2xl border border-border-strong bg-surface p-4 sm:p-6 lg:p-8 shadow-sm">
            {/* Plane 1: Observability */}
            <div className="rounded-xl border border-border bg-surface-sunken/70 p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-fg-muted">
                  01 · Telemetry &amp; Observability Plane
                </span>
                <span className="font-mono text-[10px] text-fg-muted">Read-only ingestion</span>
              </div>
              <div className="flex flex-col items-stretch gap-2 lg:flex-row lg:items-center">
                {OBSERVABILITY_NODES.map((node, index) => (
                  <div key={node.id} className="flex flex-1 flex-col items-center gap-2 lg:flex-row">
                    <div
                      className={`w-full rounded-lg border px-4 py-3 text-center ${PLANE_STYLES[node.plane]}`}
                    >
                      <p className="text-sm font-semibold text-fg">{node.label}</p>
                      <p className="mt-0.5 font-mono text-[11px] text-fg-muted">{node.sublabel}</p>
                    </div>
                    {index < OBSERVABILITY_NODES.length - 1 && (
                      <>
                        <ArrowRight
                          className="hidden h-4 w-4 shrink-0 text-accent lg:block"
                          aria-hidden="true"
                        />
                        <ArrowDown
                          className="h-4 w-4 shrink-0 text-accent lg:hidden"
                          aria-hidden="true"
                        />
                      </>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Connector down */}
            <div className="flex justify-center py-2" aria-hidden="true">
              <div className="flex flex-col items-center text-accent">
                <span className="h-4 w-px bg-accent/60" />
                <ArrowDown className="h-4 w-4 -mt-1" />
              </div>
            </div>

            {/* Plane 2: Control & AI */}
            <div className="rounded-xl border border-accent/35 bg-surface-sunken/70 p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-accent">
                  02 · Control &amp; Investigation Plane
                </span>
                <span className="font-mono text-[10px] text-fg-muted">
                  orgId scoped · redacted prompts · zero eval/ mount
                </span>
              </div>

              <div className="flex flex-col items-stretch gap-2 lg:flex-row lg:items-center">
                <div className="flex-1 rounded-lg border border-accent/45 bg-surface-elevated px-4 py-3.5 text-center">
                  <p className="text-sm font-semibold text-fg">API / BullMQ</p>
                  <p className="mt-0.5 font-mono text-[11px] text-fg-muted">
                    Auth · RBAC · Redaction · Audit Chain
                  </p>
                </div>

                <ArrowRight
                  className="hidden h-4 w-4 shrink-0 text-accent lg:block"
                  aria-hidden="true"
                />
                <ArrowDown
                  className="mx-auto h-4 w-4 shrink-0 text-accent lg:hidden"
                  aria-hidden="true"
                />

                <div className="flex-1 rounded-lg border border-accent/45 bg-accent-soft px-4 py-3.5 text-center">
                  <p className="text-sm font-semibold text-fg">LangGraph AI</p>
                  <p className="mt-0.5 font-mono text-[11px] text-fg-secondary">
                    Parallel lanes · Critic · Draft postmortem
                  </p>
                </div>

                <div className="flex items-center justify-center">
                  <ArrowLeftRight
                    className="h-4 w-4 shrink-0 text-accent"
                    aria-hidden="true"
                  />
                </div>

                <div className="flex-1 rounded-lg border border-accent/45 bg-surface-elevated px-4 py-3.5 text-center">
                  <p className="text-sm font-semibold text-fg">Qdrant / Ollama / Groq / NVIDIA</p>
                  <p className="mt-0.5 font-mono text-[11px] text-fg-muted">
                    Hybrid RAG chunks + model providers
                  </p>
                </div>
              </div>
            </div>

            {/* Trust boundary divider */}
            <div className="my-3 flex items-center gap-3">
              <div className="h-px flex-1 bg-warn-border" aria-hidden="true" />
              <span className="inline-flex items-center gap-1.5 rounded-full border border-warn-border bg-warn-bg px-3 py-1 font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-warn">
                <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                Execution Trust Boundary · No Direct AI Writes
              </span>
              <div className="h-px flex-1 bg-warn-border" aria-hidden="true" />
            </div>

            {/* Plane 3: Human Gate & Execution */}
            <div className="rounded-xl border border-ok-border/70 bg-surface-sunken/70 p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-ok">
                  03 · Human Approval &amp; Isolated Execution Plane
                </span>
                <span className="font-mono text-[10px] text-fg-muted">
                  Per-org kill switch checked before execution
                </span>
              </div>
              <div className="flex flex-col items-stretch gap-2 lg:flex-row lg:items-center">
                {EXECUTION_NODES.map((node, index) => (
                  <div key={node.id} className="flex flex-1 flex-col items-center gap-2 lg:flex-row">
                    <div
                      className={`w-full rounded-lg border px-4 py-3 text-center ${
                        index === 0
                          ? 'border-warn-border bg-warn-bg/70'
                          : PLANE_STYLES[node.plane]
                      }`}
                    >
                      <p className="text-sm font-semibold text-fg">{node.label}</p>
                      <p className="mt-0.5 font-mono text-[11px] text-fg-secondary">
                        {node.sublabel}
                      </p>
                    </div>
                    {index < EXECUTION_NODES.length - 1 && (
                      <>
                        <ArrowRight
                          className="hidden h-4 w-4 shrink-0 text-ok lg:block"
                          aria-hidden="true"
                        />
                        <ArrowDown
                          className="h-4 w-4 shrink-0 text-ok lg:hidden"
                          aria-hidden="true"
                        />
                      </>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Compact inline SVG data-flow legend (zero external assets) */}
            <div className="mt-6 hidden md:block">
              <svg
                viewBox="0 0 960 64"
                role="img"
                aria-labelledby="arch-svg-title arch-svg-desc"
                className="w-full h-auto"
              >
                <title id="arch-svg-title">OpsPilot End-to-End Request Flow</title>
                <desc id="arch-svg-desc">
                  Linear signal path from Demo/Services through OTel Collector, Prom/Loki/Tempo, API/BullMQ, LangGraph AI with Qdrant and model providers, Human Approval (TOTP), Isolated Executor, to Runtime.
                </desc>
                <line
                  x1="28"
                  y1="32"
                  x2="932"
                  y2="32"
                  stroke="var(--op-border-strong)"
                  strokeWidth="2"
                  strokeDasharray="6 6"
                />
                {[
                  { x: 28, label: 'Services', color: 'var(--op-fg-muted)' },
                  { x: 158, label: 'OTel', color: 'var(--op-fg-muted)' },
                  { x: 288, label: 'Prom/Loki/Tempo', color: 'var(--op-fg-muted)' },
                  { x: 430, label: 'API/BullMQ', color: 'var(--op-accent)' },
                  { x: 562, label: 'LangGraph+RAG', color: 'var(--op-accent)' },
                  { x: 706, label: 'TOTP Gate', color: 'var(--op-warn)' },
                  { x: 826, label: 'Executor', color: 'var(--op-ok)' },
                  { x: 932, label: 'Runtime', color: 'var(--op-ok)' },
                ].map((pt) => (
                  <g key={pt.label}>
                    <circle
                      cx={pt.x}
                      cy={32}
                      r="6"
                      fill="var(--op-surface)"
                      stroke={pt.color}
                      strokeWidth="2.5"
                    />
                    <text
                      x={pt.x}
                      y={54}
                      textAnchor="middle"
                      fill="var(--op-fg-muted)"
                      fontSize="10"
                      fontFamily="var(--font-mono)"
                    >
                      {pt.label}
                    </text>
                  </g>
                ))}
              </svg>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
