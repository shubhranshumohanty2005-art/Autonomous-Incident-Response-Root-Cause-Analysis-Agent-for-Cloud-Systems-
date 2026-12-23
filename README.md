# OpsPilot — Autonomous Incident Response & Root-Cause Analysis Agent

OpsPilot watches logs, metrics, traces, and deployments across microservices. When an incident occurs it correlates alerts, launches parallel specialist AI agents, ranks probable root causes with verifiable evidence citations, proposes allow-listed safe remediations behind human approval, verifies recovery, and drafts a blameless postmortem.

> **Project Status:** **Wave 0 (Foundation & Contracts) complete.** Ready for parallel Wave 1 build (`apps/web`, `apps/api`, `apps/ai`, `demo` + `infra`).

## Architecture & Repository Layout

```text
opspilot/
  apps/
    web/          React + Vite + Tailwind v4 control-room UI (Agent A)
    api/          Node.js + Express 5 + Mongoose + BullMQ + Socket.IO (Agent B)
    ai/           Python 3.11 + FastAPI + Pydantic + LangGraph + ML + RAG (Agent C)
  packages/
    shared/       Canonical Zod v4 schemas, Socket.IO contracts, JSON Schema export, mock server
  demo/           4 instrumented demo services, loadgen, chaos scenarios (Agent D)
  infra/          Compose configs, OTel, Prometheus, Alertmanager, Loki, Tempo, Grafana (Agent D)
  knowledge/      Runbooks & postmortems for RAG (Agent C)
  eval/           20+ labelled replay scenarios & runner (Agent D)
  scripts/        Seed, knowledge ingest, model training, dev.ps1 helper
  docs/           Architecture, OpenAPI 3.1 spec, security, coordination, status, demo
```

## Quickstart (Wave 0)

```powershell
# 1. Copy env template (never commit real secrets!)
cp .env.example .env

# 2. Install dependencies & Python 3.11 venv (Windows PowerShell)
.\scripts\dev.ps1 -Task setup

# 3. Run lint, typecheck (includes Dockerized mypy on Windows), and contract tests
.\scripts\dev.ps1 -Task lint
.\scripts\dev.ps1 -Task typecheck
.\scripts\dev.ps1 -Task test

# 4. Start the contract mock server on http://localhost:4010
.\scripts\dev.ps1 -Task mock
```

> **Windows note:** `scripts/dev.ps1` dynamically locates a working `pnpm` (preferring `npm config get prefix` before falling back to `PATH`) and runs `mypy` inside `python:3.11-slim` Docker if available so Windows Smart App Control DLL policies do not block strict Python type checking.
```

## Key Docs
- [OpenAPI 3.1 Spec](docs/api/openapi.yaml)
- [Architecture](docs/architecture/README.md) & [MongoDB Indexes / TTL](docs/architecture/mongodb-indexes.md)
- [Security Design](docs/security/README.md)
- [Agent Coordination Protocol](docs/coordination.md)
- [Live Status Board](docs/status.md)

## Security & Free-Tier Guarantees
- **Authentication:** Google Sign-In (Firebase Auth) + email OTP via Gmail SMTP / App Password (no paid SMS / Blaze plan).
- **LLM Keys:** Groq & NVIDIA NIM keys stay strictly inside `apps/ai` and never reach the browser. Recorded-response mode enables offline tests and CI.
- **No Fake Metrics:** Mock fixtures live strictly in `@opspilot/shared/fixtures` and the mock server and are explicitly labelled `[MOCK]`. Evaluation scores will be measured from real scenario runs in Wave 2/3.
