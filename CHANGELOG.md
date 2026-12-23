# Changelog

All notable changes to OpsPilot are documented in this file. Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased] — `v1.0.0-demo` (Pending Approval; Not Yet Tagged)

### Added
- **Public Control-Room Landing Page (`apps/web`)**: Lazy-loaded `/` route (`LandingPage`, ~15.7 kB gzip) with dark/light themes, strict CSP compatibility (no inline scripts or external CDNs), responsive desktop & mobile layouts, and real Playwright screenshots under `docs/assets/`.
- **Windows One-Click Launcher (`run.bat`, `stop.bat`, `scripts/run-launcher.ps1`)**: Supports `core`, `demo`, `full`, and `stop` modes; safe for paths with spaces and `&`; copies `.env.example` to `.env` if missing without overwriting or printing secrets.
- **Hard Holdout & Live LangGraph Evaluations (`eval/`)**: Added 8 unseen `hard_holdout` scenarios (`40` total: 10 `tune`, 22 `test`, 8 `hard_holdout`), executed real-token LangGraph runs on both `hard_holdout` (`24,745` tokens) and full `test` (`77,772` tokens, `10/154` fallbacks), and wrote full honest reports under `eval/reports/`.
- **Repository Governance & Security Docs**: Added `SECURITY.md`, `CONTRIBUTING.md`, `docs/demo.md`, `docs/security-review.md`, `docs/RELEASE-CHECKLIST.md`, `docs/release-notes/v1.0.0-demo.md`, and `.gitleaks.toml`.
- **CI Fixes**: Built `@opspilot/shared` before `pnpm typecheck`, fixed strict `mypy` errors across `apps/ai/app/`, switched `apps/api` CI tests to a `mongo:8.0` service container (eliminating parallel `mongodb-memory-server` download races), removed `|| true` from `pnpm audit --prod --audit-level=high`, and pinned `@grpc/grpc-js: 1.14.7` to resolve `GHSA-m9gg-hp2v-232j`.

### Fixed
- **FastAPI 422 Secret Scrubbing (`apps/ai/app/main.py`)**: Custom `RequestValidationError` handler strips raw `input` values and redacts `msg`.
- **LLM Role Model Env Wiring (`apps/ai/app/llm/{groq,nvidia}.py`)**: Reads `LLM_MODEL_<ROLE>` env vars instead of retired defaults (`404`/`410`).
- **Executor Control Header & Status Probe (`apps/executor/src/lib/controlClient.ts`)**: Uses `X-Demo-Control-Token` and `GET /_control/status`.
- **Full Live Demo Verification**: End-to-end continuous run with Prometheus (`bad_deploy` → 3 firing alerts → HMAC webhook → 1 incident → LangGraph investigation → rollback dry-run → four-eyes admin TOTP approval → `apps/executor` rollback → Prometheus recovery `status: "verified"` → Markdown postmortem export → audit chain `valid: true`).

## [wave-2] (`a0c21f9`) — Intelligence, Security, Executor & Eval
- Multi-tenant `orgId` isolation across MongoDB, Redis, BullMQ, Socket.IO, Qdrant, and Drain3.
- Isolated `apps/executor` service with allow-listed actions (`restart`, `rollback`, `scale`, `feature_flag`), distributed per-service lock, idempotency keys, version drift checks, and Prometheus recovery verifier.
- RFC 6238 TOTP (AES-256-GCM encrypted at rest, replay prevention, 10 hashed recovery codes), four-eyes separation of duties, SHA-256 `actionHash` binding, and per-org kill switch.
- Append-only SHA-256 hash-chained `AuditLog` with `GET /api/v1/audit/verify`.
- Shared canonical redactor fixture (`packages/shared/fixtures/redactor-cases.json`) verified in both Vitest and pytest.
- LangGraph parallel investigator (`planner`, `logs`, `metrics`, `traces`, `code_change`, `knowledge`, `synthesizer`, `critic`), Ollama/Groq/NVIDIA/recorded LLM router, prompt-injection framing, and draft postmortem generator.
- 32 replay scenarios (`10 tune`, `22 test`), baseline runner, hardened chaos scripts (`OPSPILOT_DEMO_ONLY=1`, auto-revert), Toxiproxy & Ollama Compose profiles, and standalone Playwright E2E suite.

## [wave-1] (`35a95ca`) — Core Services, UI, ML/RAG & Observability Stack
- `apps/web` control-room UI with dark/light themes, Google Sign-In + 6-box OTP, role guards, and all dashboard screens.
- `apps/api` Express 5 + Mongoose 9 + Redis/BullMQ + Socket.IO + Firebase Admin + HMAC Email OTP + RBAC + hashed API keys + HMAC webhooks.
- `apps/ai` Drain3 log templates, anomaly detectors (z-score, Isolation Forest, Prophet, PyTorch CPU LSTM autoencoder), severity classifier, Qdrant hybrid RAG with citations, and runbooks.
- `demo/` 4 OTel-instrumented microservices (`gateway`, `catalog`, `checkout`, `payment`), load generator, chaos scripts, and Compose observability stack.

## [wave-0-contracts] (`885f93f`) — Monorepo Scaffold & Shared Contracts
- pnpm workspace monorepo, Zod v4 schemas, OpenAPI 3.1 spec, Socket.IO contracts, matching Pydantic v2 models, Docker Compose skeleton, `.env.example`, CI workflow, and mock server.
