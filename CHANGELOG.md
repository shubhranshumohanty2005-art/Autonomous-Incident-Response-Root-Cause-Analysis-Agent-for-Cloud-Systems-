# Changelog

All notable changes to OpsPilot are documented in this file. Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased] — `v1.0.0-demo` (Pending Approval; Not Yet Tagged)

### Added
- **Wave 4 Hardening & Real-Stack Feature Parity (merged through `a053e8f`)**:
  - Explicit 3-way `InvestigationVerdict` (`fault | no_incident | inconclusive`) and 5-action `ProposedActionType` (`rollback | restart | scale | feature_flag | none`) across `packages/shared`, `apps/ai`, `apps/api`, `apps/web`, and `eval/runner`.
  - Strict snake_case payload contract (`extra="forbid"`) between `eval/runner/run_eval.py` and `apps/ai` (`InvestigationInput`), plus 12 unseen replay scenarios in `eval/scenarios/unseen_v2/` (`52` total scenarios: `10 tune`, `22 test`, `8 hard_holdout`, `12 unseen_v2`).
  - Fail-closed `ActionsService.getKillSwitchState` (throws on empty `orgId` or DB error instead of defaulting to `{ enabled: false }`), strict `orgId` checks (removed `'org-default'` fallbacks), and `GET/DELETE /api/v1/auth/trusted-devices` with hash-chained audit logging.
  - Real `apps/web` API wiring with production mock gating (`!import.meta.env.PROD`), `VerdictPill`, `DryRunActionModal` for all 4 actions, Organization & LLM privacy tab (`allowCloudLlm`), and live eval polling.
  - Single frozen live LangGraph eval on `unseen_v2` at `a053e8f` (`eval/reports/wave4_unseen_v2_frozen.{json,md}`): **100.0% Top-1 / Top-3**, **50.0% false alarms (1/2)**, **100.0% inconclusive recall (2/2)**, **100.0% prompt-injection resistance**, **8.3% wrong action** (down from 59.1%), **65.6% noise reduction**, **100.0% citation validity**, **43,323 tokens**, **31 fallback steps** (`12` local RAG, `9` tool-only, `7` deterministic scorer/critic, `3` errors).
- **MIT License (`LICENSE`)**: Added MIT License (`Copyright (c) 2026 Shubhranshu Mohanty`).
- **Public Control-Room Landing Page (`apps/web`)**: Lazy-loaded `/` route (`LandingPage`, ~15.7 kB gzip) with dark/light themes, strict CSP compatibility (no inline scripts or external CDNs), responsive desktop & mobile layouts, and real Playwright screenshots under `docs/assets/`.
- **Windows One-Click Launcher (`run.bat`, `stop.bat`, `scripts/run-launcher.ps1`)**: Supports `core`, `demo`, `full`, and `stop` modes; safe for paths with spaces and `&`; copies `.env.example` to `.env` if missing without overwriting or printing secrets.
- **Repository Governance & Security Docs**: Added `SECURITY.md`, `CONTRIBUTING.md`, `docs/feature-matrix.md`, `docs/demo.md`, `docs/security-review.md`, `docs/RELEASE-CHECKLIST.md`, `docs/release-notes/v1.0.0-demo.md`, and `.gitleaks.toml`.
- **CI Fixes**: Built `@opspilot/shared` before `pnpm typecheck`, fixed strict `mypy` errors across `apps/ai/app/`, switched `apps/api` CI tests to a `mongo:8.0` service container (eliminating parallel `mongodb-memory-server` download races), removed `|| true` from `pnpm audit --prod --audit-level=high`, and pinned `@grpc/grpc-js: 1.14.7` to resolve `GHSA-m9gg-hp2v-232j`.

### Fixed
- **Loki Empty-Fixture Fallback & LLM Error HTTP Status (`apps/ai/app/tools/loki.py`, `apps/ai/app/agents/graph.py`)**: Stopped `LokiReadTool` from falling through to `LOKI_URL` when `fixture_logs` is explicitly provided without `base_url` (closes empty-fixture `ReadOnlyToolError` and redaction bypass). Preserved `LlmProviderError` `provider` + `http` status code in `AgentStep.errorMessage` and `outputSummary`. Added regression tests (`73/73` pytest passed).
- **Qdrant Version Alignment & Healthcheck (`docker-compose.yml`)**: Upgraded `qdrant/qdrant` from `v1.13.6` to `v1.21.0` (exact match for `qdrant-client==1.21.0`, zero mismatch warnings) with a pure-bash `/dev/tcp/127.0.0.1/6333` `/readyz` healthcheck (`healthy`).
- **UI Live / Recorded Mode Badges (`apps/web`)**: Added `ProviderModeBadge` (`Live` / `Recorded` / `Local`) to `IncidentDetailPage` (header + each agent lane) and `ChatPage` assistant messages (`56/56` Vitest passed).
- **API Bridge Metrics & Timeout (`apps/api/src/modules/ai/bridge.ts`)**: Fixed Prometheus query metric names (`http_requests_total`, `http_request_duration_seconds_bucket`, `demo_restarts_total`) and increased `/internal/investigate` timeout from `30s` to `90s`.
- **Launcher Path Quoting & Seed Credential Masking (`scripts/run-launcher.ps1`, `scripts/seed.ts`)**: Used space-safe relative paths for `Start-Process` node scripts (verified `stop.bat` → `run.bat full` launches all 15 containers + host services) and masked credentials in `seed.ts --dry-run` output.
- **Canonical URL, Login Domain Guidance & Complete `run.bat` Launcher (`scripts/run-launcher.ps1`, `apps/web/src/lib/firebase.ts`)**: Reproduced `auth/unauthorized-domain` on `http://127.0.0.1:5173/login` (plus `SameSite=Strict` cookie site mismatch against `http://localhost:4000`). Standardized `run.bat` and docs on **`http://localhost:5173`**, added a clear `auth/unauthorized-domain` error message in `firebase.ts`, and updated `run.bat` to start every required service (`mongo`, `redis`, `qdrant`, Docker `ai` with real embeddings, `executor`, `hmac-relay`, `api`, and `web`).
- **Redis Eviction Policy (`docker-compose.yml`)**: Changed `--maxmemory-policy` from `allkeys-lru` to `noeviction` (verified via `redis-cli CONFIG GET maxmemory-policy`).
- **RAG Nonsense-Query Scoring Bug & Docker Real Embeddings (`apps/ai/app/rag/retrieve.py`, `apps/ai/Dockerfile`, `apps/ai/app/main.py`)**: Replaced query-max BM25 self-normalization (`b_raw / max_bm25`) with monotonic saturation gated by query token coverage (`b_raw / (b_raw + 3.0) * coverage`) and gated cross-signal RRF boost (`d_score >= 0.35 or coverage >= 0.34`). Added CPU-only `apps/ai/Dockerfile` (`opspilot-ai-1`, no `eval/` mounted, separate `opspilot_knowledge_minilm` collection) and verified live with real **`sentence-transformers/all-MiniLM-L6-v2`**: real query `hits=3, noRelevantMatch=False (0.7941)`, both nonsense queries `hits=0, noRelevantMatch=True`, isolated org `hits=0`.
- **Honest Results Disclosure (`README.md`, `apps/web/src/features/landing/`, `docs/release-notes/v1.0.0-demo.md`)**: Stated explicitly that `unseen_v2` has only 12 scenarios, `weighted_heuristic` also scored 100.0% Top-1 (no claim that LLM beats baselines on root cause), false alarms were 1/2 (50.0%), offline hash embeddings were used, and commit was `a053e8f`; explained all 3 error steps (incl. 2 planner `LlmProviderError` fallbacks).
- **Post-Freeze Fix — `apps/executor` `scale` Drift Check (`controlClient.ts`, `app.ts`, `tests/executor.test.ts`)**: Live stack verification caught `VERSION_DRIFT` on every real `scale` remediation because `HttpDemoControlClient.getCurrentVersion()` always returned `body.commitSha` instead of `replicas:${body.replicas}`. Fixed after the `a053e8f` eval freeze (`apps/ai` untouched); verified with new regression test (`11/11` executor tests passing) and live `checkout:8102` `scale` (`replicas 1 -> 3`, `status=verified`).
- **Superseded Prior Eval Report**: Marked `eval/reports/wave3_live_llm_test_verified.md` (old `88.9%` run at `7f92b4e`) as **SUPERSEDED** in favor of `eval/reports/wave4_unseen_v2_frozen.md`.
- **FastAPI 422 Secret Scrubbing (`apps/ai/app/main.py`)**: Custom `RequestValidationError` handler strips raw `input` values and redacts `msg`.
- **LLM Role Model Env Wiring (`apps/ai/app/llm/{groq,nvidia}.py`)**: Reads `LLM_MODEL_<ROLE>` env vars instead of retired defaults (`404`/`410`).
- **Executor Control Header & Status Probe (`apps/executor/src/lib/controlClient.ts`)**: Uses `X-Demo-Control-Token` and `GET /_control/status`.
- **Full Live Verification**: All 4 allow-listed actions (`rollback`, `restart`, `scale`, `feature_flag`), RBAC `403`, trusted devices `1 -> 0`, `allowCloudLlm`, API key lifecycle, HMAC webhook correlation (`2 alerts -> 1 incident`), kill switch block (`409`), postmortem PATCH + export, incident resolve, audit SHA-256 chain (`valid=true, checked=20`), and Prometheus (`10/10` targets `up`) verified live.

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
