# Contributing to OpsPilot (`CONTRIBUTING.md`)

Thank you for contributing to OpsPilot! Please follow these conventions so changes remain safe, testable, and aligned with the repository architecture.

## Prerequisites

- **Node.js** `>= 22` and **pnpm** `12.30.1`
- **Python** `3.11` or `3.12` (for `apps/ai`)
- **Docker Desktop** (for MongoDB, Redis, Qdrant, and optional observability/demo profiles)

## Repository Layout

- `apps/web/` — React 19, Vite, Tailwind v4, TypeScript strict UI + public landing page
- `apps/api/` — Express 5, Mongoose 9, Redis, BullMQ 6, Socket.IO, Firebase Auth + Email OTP + TOTP
- `apps/executor/` — Isolated remediation executor service (allow-listed actions only)
- `apps/ai/` — Python 3.11, FastAPI, Pydantic v2, LangGraph, Drain3, Qdrant, LLM provider router
- `packages/shared/` — Canonical Zod v4 schemas, Socket.IO contracts, shared secret/PII redactor
- `demo/` — 4 OpenTelemetry-instrumented microservices (`gateway`, `catalog`, `checkout`, `payment`), load generator, and chaos scripts
- `infra/` — Docker Compose profiles, OTel Collector, Prometheus, Alertmanager, Loki, Tempo, Grafana
- `eval/` — Labelled replay scenarios (`tune`, `test`, `hard_holdout`) and benchmark runner
- `docs/` — Architecture, OpenAPI, security review, threat model, operations, and demo scripts

## Local Setup

```bash
cp .env.example .env   # Fill required values; never commit .env
pnpm install --frozen-lockfile
pnpm build
pnpm typecheck
pnpm lint
pnpm test
```

On Windows, you can double-click `run.bat` (or run `run.bat core` / `run.bat demo` / `run.bat full` / `run.bat stop`).

## Security & Quality Rules

Read [AGENTS.md](AGENTS.md) and [.agents/rules/security.md](.agents/rules/security.md) before modifying code:

1. **Validate all inputs** (`zod` in Node/TS, `pydantic` in Python).
2. **Scope every tenant query** by `orgId` taken from the verified session or hashed API key — never from request bodies or query parameters.
3. **Never add secret/PII leaks or bypass redaction.** Keep `packages/shared/fixtures/redactor-cases.json` passing in both Vitest and pytest.
4. **Never mount `eval/` into `apps/ai` or leak ground-truth labels into prompts/models.**
5. **Never tune weights or prompts on `test` or `hard_holdout` splits** — use only `tune` and evaluate changes on fresh unseen scenarios.
6. **Never skip, delete, or weaken tests** or add `continue-on-error` to CI checks to make a run pass.
7. **Pin dependency versions** and commit `pnpm-lock.yaml` when dependencies change.

## Pull Request Checklist

- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test`, and `pnpm build` pass locally.
- [ ] For `apps/ai` changes: `ruff check apps/ai`, `mypy --config-file apps/ai/pyproject.toml apps/ai/app`, and `pytest apps/ai/tests` pass.
- [ ] New features include automated tests (mocked/recorded LLM mode — no real API keys in CI).
- [ ] No real secrets, `.env` files, or unlabelled mock data presented as real measurements.
- [ ] Update documentation and evaluation provenance if behavior or measured results changed.
