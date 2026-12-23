import { Link } from 'react-router-dom';
import { MotionConfig } from 'framer-motion';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BookOpenCheck,
  Bot,
  Cpu,
  EyeOff,
  FileCheck2,
  Fingerprint,
  Github,
  KeyRound,
  Layers,
  Lock,
  MessageSquareText,
  Network,
  Power,
  Radar,
  Scale,
  ShieldAlert,
  ShieldCheck,
  Split,
  Workflow,
} from 'lucide-react';
import {
  FEATURES,
  GITHUB_REPO_URL,
  PIPELINE_STEPS,
  PROBLEMS,
  SAFETY_CONTROLS,
} from './landingData';
import { LandingHeader } from './LandingHeader';
import { HeroSection } from './HeroSection';
import { ArchitectureSection } from './ArchitectureSection';
import { ScreenshotGallery } from './ScreenshotGallery';
import { ResultsAndRunSection } from './ResultsAndRunSection';
import { Reveal, SectionHeading } from './LandingMotion';

const PROBLEM_ICONS = [AlertTriangle, Split, ShieldAlert, EyeOff] as const;
const PIPELINE_ICONS = [Radar, Bot, KeyRound, Cpu, FileCheck2] as const;
const FEATURE_ICONS = [
  Workflow,
  Scale,
  BookOpenCheck,
  Lock,
  FileCheck2,
  MessageSquareText,
] as const;
const SAFETY_ICONS = [
  Network,
  KeyRound,
  Power,
  EyeOff,
  ShieldAlert,
  Fingerprint,
  ShieldCheck,
] as const;

export function LandingPage() {
  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen bg-canvas text-fg selection:bg-accent-soft selection:text-fg">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-accent focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-accent-fg focus:shadow-lg"
        >
          Skip to main content
        </a>

        <LandingHeader />

        <main id="main-content">
          <HeroSection />

          {/* The Problem */}
          <section
            id="problem"
            aria-labelledby="problem-heading"
            className="border-b border-border/80 bg-surface-sunken/35 py-16 sm:py-20"
          >
            <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
              <Reveal>
                <SectionHeading
                  id="problem-heading"
                  eyebrow="The Problem"
                  title="Why incident response still stalls — and why blind AI makes it worse"
                  description="Modern distributed outages fail in predictable ways. OpsPilot addresses telemetry sprawl and unsafe automation without trading away operator control."
                />
              </Reveal>

              <div className="mt-10 grid grid-cols-1 gap-4 sm:grid-cols-2">
                {PROBLEMS.map((problem, index) => {
                  const Icon = PROBLEM_ICONS[index % PROBLEM_ICONS.length]!;
                  return (
                    <Reveal
                      key={problem.id}
                      delay={index * 0.05}
                      className="rounded-xl border border-border bg-surface p-5 sm:p-6 transition-colors hover:border-border-strong"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-danger-border/70 bg-danger-bg text-danger">
                          <Icon className="h-4.5 w-4.5" aria-hidden="true" />
                        </span>
                        <span className="font-mono text-[10px] font-semibold text-fg-muted">
                          {problem.code}
                        </span>
                      </div>
                      <h3 className="mt-4 text-base font-semibold text-fg">{problem.title}</h3>
                      <p className="mt-2 text-sm text-fg-secondary leading-relaxed">
                        {problem.description}
                      </p>
                      <p className="mt-3 border-t border-border/70 pt-3 text-xs text-fg-muted">
                        {problem.impact}
                      </p>
                    </Reveal>
                  );
                })}
              </div>
            </div>
          </section>

          {/* How It Works — 5-step pipeline */}
          <section
            id="how-it-works"
            aria-labelledby="how-it-works-heading"
            className="border-b border-border/80 py-16 sm:py-20"
          >
            <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
              <Reveal>
                <SectionHeading
                  id="how-it-works-heading"
                  eyebrow="How It Works"
                  title="Five-stage human-gated incident lifecycle"
                  description="From initial anomaly detection through approved remediation and draft postmortem review."
                />
              </Reveal>

              <ol className="mt-10 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-5">
                {PIPELINE_STEPS.map((stage, index) => {
                  const Icon = PIPELINE_ICONS[index % PIPELINE_ICONS.length]!;
                  const isGate = stage.id === 'approve';
                  return (
                    <li key={stage.id} className="relative flex">
                      <Reveal
                        delay={index * 0.05}
                        className={`flex w-full flex-col rounded-xl border p-5 ${
                          isGate
                            ? 'border-warn-border bg-warn-bg/35'
                            : 'border-border bg-surface'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border ${
                              isGate
                                ? 'border-warn-border bg-warn-bg text-warn'
                                : 'border-accent/40 bg-accent-soft text-accent'
                            }`}
                          >
                            <Icon className="h-4 w-4" aria-hidden="true" />
                          </span>
                          <span className="font-mono text-xs font-bold text-fg-muted">
                            {stage.step}
                          </span>
                        </div>

                        <h3 className="mt-4 text-base font-semibold text-fg">{stage.title}</h3>
                        <p className="mt-0.5 font-mono text-[11px] text-accent">
                          {stage.subtitle}
                        </p>
                        <p className="mt-2.5 flex-1 text-xs text-fg-secondary leading-relaxed">
                          {stage.detail}
                        </p>
                        <p className="mt-4 border-t border-border/70 pt-2.5 font-mono text-[10px] text-fg-muted">
                          {stage.guardrail}
                        </p>
                      </Reveal>
                      {index < PIPELINE_STEPS.length - 1 && (
                        <ArrowRight
                          className="pointer-events-none hidden lg:block absolute -right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-border-strong z-10"
                          aria-hidden="true"
                        />
                      )}
                    </li>
                  );
                })}
              </ol>
            </div>
          </section>

          {/* Features Grid */}
          <section
            id="features"
            aria-labelledby="features-heading"
            className="border-b border-border/80 bg-surface-sunken/35 py-16 sm:py-20"
          >
            <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
              <Reveal>
                <SectionHeading
                  id="features-heading"
                  eyebrow="Capabilities"
                  title="Engineered for transparent evidence and safe operator workflows"
                  description="Every lane shows what tool ran, what chunk was cited, and why a hypothesis ranked where it did."
                />
              </Reveal>

              <div className="mt-10 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                {FEATURES.map((feature, index) => {
                  const Icon = FEATURE_ICONS[index % FEATURE_ICONS.length]!;
                  return (
                    <Reveal
                      key={feature.id}
                      delay={index * 0.04}
                      className="rounded-xl border border-border bg-surface p-5 transition-colors hover:border-accent/50"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-accent/35 bg-accent-soft text-accent">
                          <Icon className="h-4.5 w-4.5" aria-hidden="true" />
                        </span>
                        <span className="rounded-md border border-border bg-surface-sunken px-2 py-0.5 font-mono text-[10px] text-fg-muted">
                          {feature.tag}
                        </span>
                      </div>
                      <h3 className="mt-4 text-base font-semibold text-fg">{feature.title}</h3>
                      <p className="mt-2 text-sm text-fg-secondary leading-relaxed">
                        {feature.description}
                      </p>
                    </Reveal>
                  );
                })}
              </div>
            </div>
          </section>

          {/* Safety Controls */}
          <section
            id="safety"
            aria-labelledby="safety-heading"
            className="border-b border-border/80 py-16 sm:py-20"
          >
            <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
              <Reveal>
                <SectionHeading
                  id="safety-heading"
                  eyebrow="Safety Controls"
                  title="Defense-in-depth enforced in code, not prompts"
                  description="Seven structural guardrails govern multi-tenant isolation, approval cryptography, prompt handling, audit integrity, and runtime execution."
                />
              </Reveal>

              <div className="mt-10 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                {SAFETY_CONTROLS.map((control, index) => {
                  const Icon = SAFETY_ICONS[index % SAFETY_ICONS.length]!;
                  const isWide = index === SAFETY_CONTROLS.length - 1;
                  return (
                    <Reveal
                      key={control.id}
                      delay={index * 0.04}
                      className={`rounded-xl border border-border-strong bg-surface p-5 ${
                        isWide ? 'md:col-span-2 lg:col-span-3' : ''
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-ok-border bg-ok-bg text-ok">
                          <Icon className="h-4.5 w-4.5" aria-hidden="true" />
                        </span>
                        <span className="font-mono text-[10px] font-semibold text-fg-muted">
                          {control.code}
                        </span>
                      </div>
                      <h3 className="mt-3.5 text-base font-semibold text-fg">{control.title}</h3>
                      <p className="mt-2 text-sm text-fg-secondary leading-relaxed">
                        {control.description}
                      </p>
                      <p className="mt-3 inline-flex items-center gap-1.5 rounded-md border border-border bg-surface-sunken px-2 py-1 font-mono text-[10px] text-fg-muted">
                        <Layers className="h-3 w-3 text-ok" aria-hidden="true" />
                        {control.guarantee}
                      </p>
                    </Reveal>
                  );
                })}
              </div>
            </div>
          </section>

          <ArchitectureSection />
          <ScreenshotGallery />
          <ResultsAndRunSection />
        </main>

        {/* Footer */}
        <footer className="bg-surface-sunken py-12">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
              <div className="flex items-start gap-3">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-accent/40 bg-accent-soft">
                  <Activity className="h-4.5 w-4.5 text-accent" aria-hidden="true" />
                </span>
                <div>
                  <p className="text-sm font-bold text-fg">OpsPilot Control Room</p>
                  <p className="mt-1 max-w-xl text-xs text-fg-muted leading-relaxed">
                    Security note: Do not call production-ready before independent security review
                    &amp; advise-only pilot.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <a
                  href={GITHUB_REPO_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-9 items-center gap-2 rounded-md border border-border bg-surface px-3.5 text-xs font-medium text-fg-secondary transition-colors hover:bg-surface-hover hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  <Github className="h-4 w-4" aria-hidden="true" />
                  GitHub Repository
                </a>
                <Link
                  to="/login"
                  className="inline-flex h-9 items-center gap-1.5 rounded-md bg-accent px-4 text-xs font-semibold text-accent-fg transition-colors hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  Sign in
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>
            </div>
          </div>
        </footer>
      </div>
    </MotionConfig>
  );
}

export default LandingPage;
