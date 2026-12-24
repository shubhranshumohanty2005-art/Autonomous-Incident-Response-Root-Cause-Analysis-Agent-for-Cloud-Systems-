import { useState } from 'react';
import { AlertCircle, Check, Copy, Layers, Terminal } from 'lucide-react';
import {
  RUN_COMMANDS,
  TECH_STACK_GROUPS,
  TEST_SPLIT_RESULTS,
  UNSEEN_V2_BREAKDOWN,
  UNSEEN_V2_RESULTS,
  type EvalMetricRow,
} from './landingData';
import { Reveal, SectionHeading } from './LandingMotion';

function BaselineBars({ rows }: { rows: readonly EvalMetricRow[] }) {
  return (
    <div className="space-y-3.5">
      {rows.map((row) => (
        <div key={row.baseline}>
          <div className="flex items-baseline justify-between gap-2 text-xs">
            <span className="font-mono font-medium text-fg">{row.baseline}</span>
            <span className="font-mono font-semibold tabular-nums text-fg">
              Top-1 {row.top1.toFixed(1)}%
            </span>
          </div>
          <div
            className="mt-1.5 h-2.5 w-full overflow-hidden rounded-full bg-surface-sunken border border-border/60"
            role="img"
            aria-label={`${row.baseline} Top-1 accuracy ${row.top1.toFixed(1)} percent`}
          >
            <div
              className="h-full rounded-full bg-accent transition-[width] duration-300"
              style={{ width: `${Math.min(100, Math.max(2, row.top1))}%` }}
            />
          </div>
          {row.note && (
            <p className="mt-1 font-mono text-[10px] text-fg-muted">{row.note}</p>
          )}
        </div>
      ))}
    </div>
  );
}

export function ResultsAndRunSection() {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleCopy = async (id: string, command: string) => {
    try {
      await navigator.clipboard.writeText(command);
      setCopiedId(id);
      window.setTimeout(() => {
        setCopiedId((current) => (current === id ? null : current));
      }, 2000);
    } catch {
      // Clipboard API may be unavailable in restricted contexts
      setCopiedId(null);
    }
  };

  return (
    <>
      {/* Measured Results (strictly honest) */}
      <section
        id="results"
        aria-labelledby="results-heading"
        className="border-b border-border/80 py-16 sm:py-20"
      >
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <Reveal>
            <SectionHeading
              id="results-heading"
              eyebrow="Measured Results"
              title="Honest replay evaluations, limitations included"
              description="Every metric below states its split, scenario count, commit, and execution mode verbatim. On root cause, the live LLM agent did not outperform the weighted_heuristic baseline."
            />
          </Reveal>

          <div className="mt-10 grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* test split */}
            <Reveal className="flex flex-col rounded-xl border border-border-strong bg-surface p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-accent">
                    test split · 22 scenarios
                  </span>
                  <h3 className="mt-1 text-lg font-semibold text-fg">
                    Deterministic Baselines
                  </h3>
                </div>
                <span className="rounded-md border border-border-strong bg-surface-sunken px-2.5 py-1 font-mono text-[10px] font-medium text-fg-secondary">
                  Mode: Non-LLM
                </span>
              </div>

              <div className="mt-6 flex-1">
                <BaselineBars rows={TEST_SPLIT_RESULTS} />
              </div>

              <p className="mt-6 rounded-lg border border-warn-border/80 bg-warn-bg/60 px-3.5 py-2.5 text-xs text-fg-secondary leading-relaxed">
                <span className="font-semibold text-warn">Footnote:</span> The{' '}
                <code className="font-mono text-[11px] text-fg">weighted_heuristic</code>{' '}
                score of <strong className="text-fg">100.0%</strong> reflects clean synthetic
                fixture alignment — it is <strong className="text-fg">not</strong> live LLM
                accuracy.
              </p>
            </Reveal>

            {/* unseen_v2 frozen live run */}
            <Reveal
              delay={0.08}
              className="flex flex-col rounded-xl border border-border-strong bg-surface p-5 sm:p-6"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-warn">
                    unseen_v2 split · only 12 scenarios
                  </span>
                  <h3 className="mt-1 text-lg font-semibold text-fg">
                    Frozen Live Run (commit a053e8f)
                  </h3>
                </div>
                <span className="rounded-md border border-border-strong bg-surface-sunken px-2.5 py-1 font-mono text-[10px] font-medium text-fg-secondary">
                  Offline Embeddings · Single Run
                </span>
              </div>

              <div className="mt-6">
                <BaselineBars rows={UNSEEN_V2_RESULTS} />
              </div>

              <div className="mt-6 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                {UNSEEN_V2_BREAKDOWN.map((metric) => (
                  <div
                    key={metric.label}
                    className="rounded-lg border border-border bg-surface-elevated px-3 py-2.5"
                    title={metric.hint}
                  >
                    <p className="font-mono text-[10px] text-fg-muted">{metric.label}</p>
                    <p className="mt-1 font-mono text-sm font-bold tabular-nums text-fg">
                      {metric.value}
                    </p>
                  </div>
                ))}
              </div>
              <p className="mt-3 text-[11px] text-fg-muted leading-relaxed">
                Small sample caveat: <code className="font-mono text-fg-secondary">unseen_v2</code>{' '}
                has only <strong className="text-fg">12 scenarios</strong> (8 fault, 2 control, 2
                inconclusive). <code className="font-mono text-fg-secondary">weighted_heuristic</code>{' '}
                also scored <strong className="text-fg">100.0% Top-1</strong>, so we do{' '}
                <strong className="text-fg">not</strong> claim the LLM agent beats baselines on root
                cause. False alarms were <strong className="text-fg">1 of 2 (50.0%)</strong>, and
                the run used <strong className="text-fg">offline hash embeddings</strong> on Windows
                (commit <code className="font-mono text-fg-secondary">a053e8f</code>).
              </p>
            </Reveal>
          </div>

          <Reveal delay={0.12} className="mt-6">
            <div className="flex items-start gap-3 rounded-xl border border-accent/35 bg-accent-soft/60 px-4 py-3.5 text-sm text-fg-secondary">
              <AlertCircle
                className="mt-0.5 h-4.5 w-4.5 shrink-0 text-accent"
                aria-hidden="true"
              />
              <p className="leading-relaxed">
                Full reports live in <code className="font-mono text-fg">eval/reports/</code>. The
                earlier <code className="font-mono text-fg">88.9%</code> run is marked superseded.
                Zero fabricated customer quotes or SLA numbers.
              </p>
            </div>
          </Reveal>
        </div>
      </section>

      {/* Tech Stack */}
      <section
        id="stack"
        aria-labelledby="stack-heading"
        className="border-b border-border/80 bg-surface-sunken/40 py-16 sm:py-20"
      >
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <Reveal>
            <SectionHeading
              id="stack-heading"
              eyebrow="Tech Stack"
              title="Modular monorepo built for clear separation"
              description="Web UI, Node/Express 5 API, isolated remediation executor, Python LangGraph AI worker, and OpenTelemetry observability backends."
            />
          </Reveal>

          <div className="mt-10 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {TECH_STACK_GROUPS.map((group, index) => (
              <Reveal
                key={group.category}
                delay={index * 0.05}
                className="rounded-xl border border-border bg-surface p-5"
              >
                <div className="flex items-center gap-2">
                  <Layers className="h-4 w-4 text-accent" aria-hidden="true" />
                  <h3 className="text-sm font-semibold text-fg">{group.category}</h3>
                </div>
                <ul className="mt-4 space-y-2">
                  {group.items.map((item) => (
                    <li
                      key={item}
                      className="rounded-md border border-border/80 bg-surface-elevated px-2.5 py-1.5 font-mono text-xs text-fg-secondary"
                    >
                      {item}
                    </li>
                  ))}
                </ul>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* Run Instructions */}
      <section
        id="run"
        aria-labelledby="run-heading"
        className="border-b border-border/80 py-16 sm:py-20"
      >
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:items-center">
            <Reveal className="lg:col-span-5">
              <SectionHeading
                id="run-heading"
                eyebrow="Local Quickstart"
                title="Launch locally with run.bat"
                description="Use the Windows launcher scripts to start the core control room, demo fixtures, full observability stack, or cleanly stop all services."
              />
              <p className="mt-4 rounded-lg border border-border bg-surface px-3.5 py-2.5 text-xs text-fg-secondary leading-relaxed">
                <span className="font-semibold text-fg">First-run note:</span>{' '}
                <code className="font-mono text-fg">.env</code> is automatically copied from{' '}
                <code className="font-mono text-fg">.env.example</code> on first run. Configure
                optional LLM keys or local Ollama endpoints before running live investigations.
              </p>
            </Reveal>

            <Reveal delay={0.08} className="lg:col-span-7">
              <div className="overflow-hidden rounded-xl border border-border-strong bg-surface shadow-lg shadow-black/15">
                <div className="flex items-center justify-between border-b border-border bg-surface-elevated px-4 py-2.5">
                  <div className="flex items-center gap-2">
                    <Terminal className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                    <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-fg">
                      Command Launcher
                    </span>
                  </div>
                  <span className="font-mono text-[10px] text-fg-muted">Windows CMD / PS</span>
                </div>

                <div className="divide-y divide-border/80">
                  {RUN_COMMANDS.map((entry) => {
                    const isCopied = copiedId === entry.id;
                    return (
                      <div
                        key={entry.id}
                        className="flex flex-col gap-2 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <code className="font-mono text-sm font-semibold text-accent">
                              {entry.command}
                            </code>
                            <span className="rounded border border-border bg-surface-sunken px-1.5 py-0.5 font-mono text-[10px] text-fg-muted">
                              {entry.label}
                            </span>
                          </div>
                          <p className="mt-1 text-xs text-fg-secondary">{entry.description}</p>
                        </div>

                        <button
                          type="button"
                          onClick={() => void handleCopy(entry.id, entry.command)}
                          aria-label={`Copy command ${entry.command}`}
                          className="inline-flex h-8 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-md border border-border bg-surface-elevated px-3 text-xs font-medium text-fg-secondary transition-colors hover:bg-surface-hover hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                        >
                          {isCopied ? (
                            <>
                              <Check className="h-3.5 w-3.5 text-ok" aria-hidden="true" />
                              <span className="text-ok">Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Copy</span>
                            </>
                          )}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            </Reveal>
          </div>
        </div>
      </section>
    </>
  );
}
