# OpsPilot — Autonomous Incident Response & Root-Cause Analysis Agent

[![OpsPilot CI](https://github.com/shubhranshumohanty2005-art/Autonomous-Incident-Response-Root-Cause-Analysis-Agent-for-Cloud-Systems-/actions/workflows/ci.yml/badge.svg)](https://github.com/shubhranshumohanty2005-art/Autonomous-Incident-Response-Root-Cause-Analysis-Agent-for-Cloud-Systems-/actions/workflows/ci.yml)

OpsPilot is a multi-tenant AI incident response platform that monitors microservice logs, metrics, traces, and deployments. When a failure occurs, it correlates alerts into a single incident, runs parallel read-only specialist agents (LangGraph), ranks probable root causes with verifiable evidence citations, proposes allow-listed remediations behind human approval + fresh RFC 6238 TOTP (`apps/executor` isolated boundary), verifies recovery from Prometheus, and drafts a blameless Markdown postmortem.

> **Demo Video / Live Link:** `[ADD YOUR DEMO VIDEO OR DEPLOYED URL HERE — placeholder to fill before sharing]`

## Screenshots

| Dark Mode (Desktop) | Light Mode (Desktop) |
| :---: | :---: |
| ![OpsPilot Landing Page Dark Desktop](docs/assets/landing-desktop-dark.png) | ![OpsPilot Landing Page Light Desktop](docs/assets/landing-desktop-light.png) |

| Dark Mode (Mobile) | Light Mode (Mobile) |
| :---: | :---: |
| ![OpsPilot Landing Page Dark Mobile](docs/assets/landing-mobile-dark.png) | ![OpsPilot Landing Page Light Mobile](docs/assets/landing-mobile-light.png) |

## Architecture

```mermaid
flowchart LR
  subgraph Demo["Demo Microservices & Loadgen"]
    GW["gateway :8100"] --> CAT["catalog :8101"]
    GW --> CHK["checkout :8102"]
    CHK --> PAY["payment :8103"]
  end

  subgraph Obs["Observability Stack"]
    OTEL["OTel Collector"] --> LOKI["Loki :3100"]
    OTEL --> TEMPO["Tempo :3200"]
    PROM["Prometheus :9090"] --> AM["Alertmanager :9093"]
  end

  subgraph Platform["OpsPilot Core"]
    WEB["apps/web (React 19) :5173"] <--> API["apps/api (Express 5) :4000"]
    AM -->|"HMAC Webhook"| API
    API <--> MONGO[("MongoDB")]
    API <--> REDIS[("Redis / BullMQ")]
    API <--> AI["apps/ai (FastAPI + LangGraph) :8000"]
    AI <--> QDRANT[("Qdrant")]
    AI --> LLM["LLM Router (Ollama / Groq / NVIDIA / Recorded)"]
    API -->|"Approved + actionHash + TOTP"| EXEC["apps/executor :4012"]
  end

  Demo --> OTEL
  Demo --> PROM
  EXEC -->|"Allow-listed /_control/*"| Demo
  EXEC -->|"Verify up{service}"| PROM
```

## Quick Start

### One-Click Start on Windows (`run.bat`)

No WSL, `make`, or bash required — safe for folder paths containing spaces and `&`.

```bat
run.bat          :: core + AI (Docker, real embeddings) + API + executor + HMAC relay + web UI (http://localhost:5173)
run.bat demo     :: core + AI + 4 OTel demo services + loadgen + API + executor + relay + web UI
run.bat full     :: core + AI + observability (OTel, Prom, Alertmgr, Loki, Tempo, Grafana) + demo + API + executor + relay + web UI
run.bat stop     :: stop all host & Docker services cleanly (or double-click stop.bat)
```

> **Canonical URL:** Always open **`http://localhost:5173`** (not `http://127.0.0.1:5173`). Firebase Auth authorizes `localhost` by default, and `SameSite=Strict` cookies require the UI and API (`http://localhost:4000`) to share the same site/hostname.

On a fresh clone without `.env`, `run.bat` copies `.env.example` to `.env`, lists the variables to fill in, and exits without overwriting any existing `.env` or printing secrets.

### Manual Development (Linux / macOS / Windows)

```bash
cp .env.example .env      # Fill required keys; never commit .env
pnpm install --frozen-lockfile
pnpm build
pnpm lint
pnpm typecheck
pnpm test
```

For the Python AI service:

```bash
python3 -m pip install -r apps/ai/requirements.txt
ruff check apps/ai
mypy --config-file apps/ai/pyproject.toml apps/ai/app
pytest apps/ai/tests
```

## Repository Layout

```text
opspilot/
  apps/
    web/          React 19 + Vite + Tailwind v4 control-room UI + public LandingPage (CSP, dark/light)
    api/          Express 5 + Mongoose 9 + BullMQ 6 + Socket.IO (orgId, OTP, TOTP, hash-chain audit)
    executor/     Isolated allow-listed remediation executor (ONLY component calling /_control/*)
    ai/           Python 3.11 + FastAPI + LangGraph + ML + RAG (Ollama / Groq / NVIDIA / recorded)
  packages/
    shared/       Zod v4 schemas, Socket.IO contracts, PII redactor, action/audit hash helpers
  demo/           4 OTel-instrumented microservices (gateway, catalog, checkout, payment) + chaos scripts
  infra/          Compose profiles, OTel, Prometheus, Alertmanager, Loki, Tempo, Grafana, Toxiproxy
  knowledge/      Curated runbooks & postmortem references for RAG
  eval/           52 replay scenarios (10 tune, 22 test, 8 hard_holdout, 12 unseen_v2) & evaluation runner
  scripts/        run-launcher.ps1, dev.ps1, seed.ts, ingest_knowledge.py, train_models.py, list_models.py
  docs/           SPEC, DATA-MODEL, THREAT-MODEL, PLAN, OPERATIONS, RELEASE-CHECKLIST, security-review, demo
```

## Key Features & Security Controls

- **Multi-Tenant `orgId` Isolation:** Every DB query, Redis key, BullMQ job, Socket.IO room, and Qdrant vector search is scoped by `orgId` derived strictly from the verified session or hashed API key.
- **Auth & MFA:** Firebase Google Sign-In + HMAC Email OTP (5m TTL, single-use, 5 attempts → 15m lock, 60s resend cooldown, 5/hr) **plus** RFC 6238 TOTP (AES-256-GCM encrypted at rest, replay prevention, 10 hashed single-use recovery codes) and rotating refresh-token families.
- **Safe Remediation (`apps/executor`):** Allow-listed actions only (`restart`, `rollback`, `scale`, `feature_flag`), dry-run default, 5-min expiry, SHA-256 `actionHash` binding, separation of duties (`requester !== approver` when `ENFORCE_FOUR_EYES=true`), fresh TOTP, per-org kill switch, post-action Prometheus recovery check.
- **Privacy & Guardrails:** Deterministic secret/PII redaction shared between TypeScript and Python (`packages/shared/fixtures/redactor-cases.json`), `allowCloudLlm` opt-in (local Ollama default option), prompt-injection framing, FastAPI 422 secret scrubbing, strict CSP, and sanitized Markdown.
- **Tamper-Evident Audit:** Append-only `AuditLog` with SHA-256 hash chaining (`prevHash -> entryHash`) and `GET /api/v1/audit/verify`.

## Measured Evaluation (Frozen `a053e8f`, `unseen_v2` Single Run — Offline Embeddings)

| Runner | Top-1 | Top-3 | False Alarm | Inconclusive | Injection Resist | Wrong Action | Noise Red. | Tokens | Errors / Fallbacks |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `blame_latest_deploy` (non-LLM) | 25.0% | 25.0% | 50.0% (1/2) | 100.0% | 100.0% | 58.3% | 62.5% | 0 | 0 / 0 |
| `largest_anomaly` (non-LLM) | 75.0% | 100.0% | 50.0% (1/2) | 0.0% | 100.0% | 75.0% | 62.5% | 0 | 0 / 0 |
| `weighted_heuristic` (non-LLM) | 100.0% | 100.0% | 50.0% (1/2) | 50.0% | 100.0% | 16.7% | 62.5% | 0 | 0 / 0 |
| **`ai:multi_agent:groq:rag-on` (live)** | **100.0%** | **100.0%** | **50.0%** (1/2) | **100.0%** (2/2) | **100.0%** | **8.3%** | **65.6%** | **43,323** | **3 / 31** |

**Honest Caveats:** `unseen_v2` has **only 12 scenarios** (8 fault, 2 control, 2 inconclusive). `weighted_heuristic` **also scored 100.0% Top-1**, so we do **not** claim the LLM agent beats baselines on root cause. False alarms were **1 of 2 (50.0%)** (`uv2_02`), the run used **offline hash embeddings** (`OFFLINE_TEST_EMBEDDINGS=1`) on Windows, and it ran once on commit **`a053e8f`** (not tuned or rerun). Full report & error breakdown: [`eval/reports/wave4_unseen_v2_frozen.md`](eval/reports/wave4_unseen_v2_frozen.md). Earlier `88.9%` run (`wave3_live_llm_test_verified.md`) is **superseded**. Post-freeze `apps/executor` `scale` drift fix does not modify `apps/ai` or `eval`.

## Documentation

- [Feature Matrix (Verified Status)](docs/feature-matrix.md)
- [5-Minute Demo Script & Judge Q&A](docs/demo.md)
- [Changelog](CHANGELOG.md) · [Release Notes (`v1.0.0-demo`)](docs/release-notes/v1.0.0-demo.md)
- [License (MIT)](LICENSE) · [Code of Conduct](CODE_OF_CONDUCT.md) · [Security Policy](SECURITY.md) · [Contributing Guide](CONTRIBUTING.md)
- [OpenAPI 3.1 Spec](docs/api/openapi.yaml) · [Spec](docs/SPEC.md) · [Data Model](docs/DATA-MODEL.md)
- [Threat Model](docs/THREAT-MODEL.md) · [Security Review](docs/security-review.md)
- [Release Checklist](docs/RELEASE-CHECKLIST.md) · [Operations](docs/OPERATIONS.md)
- [Evaluation Reports](eval/reports/)

> **Honest Status:** OpsPilot is a demo-ready engineering build — **not** yet certified for autonomous production writes. Complete an independent security review and an advise-only staging pilot before enabling write remediations on production infrastructure (see [docs/RELEASE-CHECKLIST.md](docs/RELEASE-CHECKLIST.md)).
