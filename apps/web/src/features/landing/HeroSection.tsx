import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  ArrowRight,
  GitBranch,
  Github,
  Lock,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { GITHUB_REPO_URL } from './landingData';

const SCHEMATIC_STAGES = [
  {
    id: 'telemetry',
    lane: 'INGEST',
    label: 'OTel → Prom / Loki / Tempo',
    badge: 'orgId scoped',
    tone: 'neutral' as const,
  },
  {
    id: 'agents',
    lane: 'INVESTIGATE',
    label: 'Parallel LangGraph + Qdrant RAG',
    badge: 'Redacted prompts',
    tone: 'accent' as const,
  },
  {
    id: 'gate',
    lane: 'APPROVE',
    label: 'Human Gate · RFC 6238 TOTP',
    badge: '5m actionHash',
    tone: 'warn' as const,
  },
  {
    id: 'executor',
    lane: 'EXECUTE',
    label: 'Isolated apps/executor Runtime',
    badge: 'Kill switch ready',
    tone: 'ok' as const,
  },
];

const TONE_CLASSES = {
  neutral: 'border-border bg-surface-sunken text-fg-secondary',
  accent: 'border-accent/40 bg-accent-soft text-accent',
  warn: 'border-warn-border bg-warn-bg text-warn',
  ok: 'border-ok-border bg-ok-bg text-ok',
} as const;

export function HeroSection() {
  return (
    <section
      id="top"
      aria-labelledby="hero-heading"
      className="relative overflow-hidden border-b border-border/80"
    >
      {/* Pure CSS control-room coordinate grid (zero external assets) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-45"
        style={{
          backgroundImage:
            'linear-gradient(to right, var(--op-border) 1px, transparent 1px), linear-gradient(to bottom, var(--op-border) 1px, transparent 1px)',
          backgroundSize: '48px 48px',
          maskImage:
            'radial-gradient(ellipse 80% 70% at 50% 30%, black 35%, transparent 100%)',
          WebkitMaskImage:
            'radial-gradient(ellipse 80% 70% at 50% 30%, black 35%, transparent 100%)',
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 right-0 h-96 w-96 rounded-full bg-accent/10 blur-3xl"
      />

      <div className="relative mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-20 lg:px-8 lg:py-24">
        <div className="grid grid-cols-1 items-center gap-12 lg:grid-cols-12 lg:gap-10">
          <div className="lg:col-span-7">
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.35 }}
              className="inline-flex items-center gap-2 rounded-full border border-border-strong bg-surface/90 px-3 py-1 font-mono text-[11px] font-medium text-fg-secondary"
            >
              <span
                className="h-2 w-2 rounded-full bg-ok motion-safe:animate-pulse"
                aria-hidden="true"
              />
              OPEN-SOURCE · HUMAN-GATED CONTROL ROOM
            </motion.div>

            <motion.h1
              id="hero-heading"
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.42, delay: 0.05 }}
              className="mt-5 text-3xl sm:text-5xl font-bold tracking-tight text-fg leading-[1.08]"
            >
              Investigate cloud incidents with evidence.{' '}
              <span className="text-accent">Remediate only with proof.</span>
            </motion.h1>

            <motion.p
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.42, delay: 0.1 }}
              className="mt-5 max-w-2xl text-base sm:text-lg text-fg-secondary leading-relaxed"
            >
              OpsPilot correlates OpenTelemetry logs, metrics, traces, deploys, and runbooks using
              parallel LangGraph agents — then routes every proposed fix through RFC 6238 TOTP
              approvals, SHA-256 action hashes, and an isolated executor.
            </motion.p>

            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.4, delay: 0.15 }}
              className="mt-8 flex flex-wrap items-center gap-3"
            >
              <Link
                to="/login"
                className="inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-accent px-5 text-sm font-semibold text-accent-fg shadow-sm transition-colors hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                Sign in
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>

              <a
                href="#architecture"
                className="inline-flex h-11 items-center justify-center gap-2 rounded-lg border border-border-strong bg-surface px-5 text-sm font-medium text-fg transition-colors hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                Explore Architecture
              </a>

              <a
                href={GITHUB_REPO_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-11 items-center justify-center gap-2 rounded-lg border border-border bg-transparent px-4 text-sm font-medium text-fg-secondary transition-colors hover:bg-surface-hover hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <Github className="h-4 w-4" aria-hidden="true" />
                GitHub
              </a>
            </motion.div>

            <dl className="mt-9 grid max-w-xl grid-cols-1 gap-3 border-t border-border/80 pt-6 sm:grid-cols-3">
              <div>
                <dt className="font-mono text-[10px] uppercase tracking-wider text-fg-muted">
                  Approval Binding
                </dt>
                <dd className="mt-1 text-sm font-semibold text-fg">SHA-256 + 5m TTL</dd>
              </div>
              <div>
                <dt className="font-mono text-[10px] uppercase tracking-wider text-fg-muted">
                  Remediation Boundary
                </dt>
                <dd className="mt-1 text-sm font-semibold text-fg">Isolated Executor</dd>
              </div>
              <div>
                <dt className="font-mono text-[10px] uppercase tracking-wider text-fg-muted">
                  Audit Trail
                </dt>
                <dd className="mt-1 text-sm font-semibold text-fg">Hash-Chained Log</dd>
              </div>
            </dl>
          </div>

          <motion.div
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.48, delay: 0.12 }}
            className="lg:col-span-5"
          >
            <div className="rounded-xl border border-border-strong bg-surface/95 shadow-2xl shadow-black/20 overflow-hidden">
              <div className="flex items-center justify-between border-b border-border bg-surface-elevated px-4 py-2.5">
                <div className="flex items-center gap-2">
                  <Terminal className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                  <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-fg">
                    Control Plane Schematic
                  </span>
                </div>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-ok-border bg-ok-bg px-2 py-0.5 font-mono text-[10px] font-medium text-ok">
                  <span
                    className="h-1.5 w-1.5 rounded-full bg-ok motion-safe:animate-pulse"
                    aria-hidden="true"
                  />
                  GUARDRAILS
                </span>
              </div>

              <div className="p-4 space-y-2.5">
                {SCHEMATIC_STAGES.map((stage, idx) => (
                  <div key={stage.id} className="relative">
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface-elevated px-3.5 py-2.5">
                      <div className="min-w-0">
                        <p className="font-mono text-[10px] font-semibold tracking-[0.14em] text-fg-muted">
                          {stage.lane}
                        </p>
                        <p className="mt-0.5 text-xs sm:text-sm font-medium text-fg">
                          {stage.label}
                        </p>
                      </div>
                      <span
                        className={`inline-flex shrink-0 items-center rounded-md border px-2 py-0.5 font-mono text-[10px] font-medium ${TONE_CLASSES[stage.tone]}`}
                      >
                        {stage.badge}
                      </span>
                    </div>
                    {idx < SCHEMATIC_STAGES.length - 1 && (
                      <div
                        aria-hidden="true"
                        className="ml-6 h-2.5 w-px bg-border-strong"
                      />
                    )}
                  </div>
                ))}

                <div className="mt-3 grid grid-cols-2 gap-2 border-t border-border pt-3 text-[11px]">
                  <div className="flex items-center gap-2 rounded-md border border-border bg-surface-sunken px-2.5 py-2 text-fg-secondary">
                    <Lock className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
                    <span className="truncate font-mono">zero eval/ mount</span>
                  </div>
                  <div className="flex items-center gap-2 rounded-md border border-border bg-surface-sunken px-2.5 py-2 text-fg-secondary">
                    <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-ok" aria-hidden="true" />
                    <span className="truncate font-mono">4-eyes enforced</span>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-1 font-mono text-[10px] text-fg-muted">
                  <span className="inline-flex items-center gap-1">
                    <GitBranch className="h-3 w-3" aria-hidden="true" />
                    Architecture illustration
                  </span>
                  <span>No live metrics simulated</span>
                </div>
              </div>
            </div>
          </motion.div>
        </div>
      </div>
    </section>
  );
}
