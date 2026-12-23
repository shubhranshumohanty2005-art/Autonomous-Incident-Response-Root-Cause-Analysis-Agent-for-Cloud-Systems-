# OpsPilot — Autonomous Incident Response & Root-Cause Analysis Agent

OpsPilot is a multi-tenant AI incident response platform that watches microservice logs, metrics, traces, and deployments. When something breaks it correlates alerts into one incident, runs parallel specialist agents (LangGraph), ranks probable root causes with verifiable evidence citations, proposes allow-listed remediations behind human approval + fresh RFC 6238 TOTP (`apps/executor` isolated boundary), verifies recovery from metrics, and drafts a blameless postmortem.

## One-Click Start on Windows (`run.bat`)

No WSL, `make`, or bash required — safe for folder paths containing spaces and `&`.

```bat
run.bat          :: core (default, lightest: Mongo, Redis, Qdrant, Web UI)
run.bat demo     :: core + 4 OTel demo services + loadgen + [SEED] preview
run.bat full     :: core + observability (OTel, Prom, Alertmgr, Loki, Tempo, Grafana) + demo
run.bat stop     :: stop everything cleanly (or double-click stop.bat)
```

On a fresh clone without `.env`, `run.bat` copies `.env.example` to `.env`, lists the variables to fill in, and exits without overwriting any existing `.env` or printing secrets.

## Architecture & Repository Layout

```text
opspilot/
  apps/
    web/          React 19 + Vite + Tailwind v4 control-room UI (CSP, SafeMarkdown, dark/light)
    api/          Express 5 + Mongoose 9 + BullMQ 6 + Socket.IO (orgId, OTP, TOTP, hash-chain audit)
    executor/     Isolated allow-listed remediation executor (ONLY component calling /_control/*)
    ai/           Python 3.11 + FastAPI + LangGraph + ML + RAG (Ollama / Groq / NVIDIA / recorded)
  packages/
    shared/       Zod v4 schemas, Socket.IO contracts, PII redactor, action/audit hash helpers
  demo/           4 OTel-instrumented microservices (gateway, catalog, checkout, payment) + chaos scripts
  infra/          Compose profiles, OTel, Prometheus, Alertmanager, Loki, Tempo, Grafana, Toxiproxy
  knowledge/      Curated runbooks & postmortem references for RAG
  eval/           40 replay scenarios (10 tune, 22 test, 8 hard_holdout) & evaluation runner
  scripts/        run-launcher.ps1, dev.ps1, seed.ts, ingest_knowledge.py, train_models.py, list_models.py
  docs/           SPEC, DATA-MODEL, THREAT-MODEL, PLAN, OPERATIONS, RELEASE-CHECKLIST, security-review
```

## Key Features & Security Controls
- **Multi-Tenant `orgId` Isolation:** Every DB query, Redis key, BullMQ job, Socket.IO room, and Qdrant vector search is scoped by `orgId` derived strictly from the verified session or hashed API key.
- **Auth & MFA:** Firebase Google Sign-In + HMAC Email OTP (5m TTL, single-use, 5 attempts → 15m lock, 60s resend cooldown, 5/hr) **plus** RFC 6238 TOTP (AES-256-GCM encrypted at rest, replay prevention, 10 hashed single-use recovery codes) and rotating refresh-token families.
- **Safe Remediation (`apps/executor`):** Allow-listed actions only (`restart`, `rollback`, `scale`, `feature_flag`), dry-run default, 5-min expiry, SHA-256 `actionHash` binding, separation of duties (`requester !== approver` when `ENFORCE_FOUR_EYES=true`), fresh TOTP, per-org kill switch, post-action Prometheus recovery check.
- **Privacy & Guardrails:** Deterministic secret/PII redaction shared between TypeScript and Python (`packages/shared/fixtures/redactor-cases.json`), `allowCloudLlm` opt-in (local Ollama default option), prompt-injection framing, FastAPI 422 secret scrubbing, strict CSP, and sanitized Markdown.
- **Tamper-Evident Audit:** Append-only `AuditLog` with SHA-256 hash chaining (`prevHash -> entryHash`) and `GET /api/v1/audit/verify`.

## Manual Verification Commands

```powershell
# Node checks (portable pnpm detection)
.\scripts\dev.ps1 -Task lint
.\scripts\dev.ps1 -Task typecheck
.\scripts\dev.ps1 -Task test

# Python AI & eval checks
apps\ai\.venv\Scripts\python.exe -m ruff check apps/ai eval/runner/
apps\ai\.venv\Scripts\python.exe -m pytest apps/ai/tests -v
apps\ai\.venv\Scripts\python.exe eval/runner/run_eval.py --split hard_holdout

# Playwright E2E
npx --yes @playwright/test test --config=apps/web/tests/e2e/playwright.config.ts
```

## Key Docs
- [OpenAPI 3.1 Spec](docs/api/openapi.yaml)
- [Specification](docs/SPEC.md) · [Data Model](docs/DATA-MODEL.md) · [Threat Model](docs/THREAT-MODEL.md)
- [Security Review](docs/security-review.md) · [Release Checklist](docs/RELEASE-CHECKLIST.md) · [Operations](docs/OPERATIONS.md)
- [Eval Baseline Reports](eval/reports/)

> **Honest Status:** Do not call OpsPilot "production-ready" until an independent security review and an advise-only pilot complete cleanly (see [docs/RELEASE-CHECKLIST.md](docs/RELEASE-CHECKLIST.md)).
