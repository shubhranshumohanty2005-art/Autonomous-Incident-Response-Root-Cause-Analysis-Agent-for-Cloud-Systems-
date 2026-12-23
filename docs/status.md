# OpsPilot Wave & Agent Status

> Every agent updates its own row whenever completing a milestone or hitting a blocker.

## Current Phase
- **Wave:** Wave 1 (Core Build) — **MERGED** (tagged `wave-1` after verification).

## Agent Board

| Agent | Branch | Owned Scope | Done | Doing | Blocked |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Lead / Integrator** | `main` | `packages/shared/`, `docs/api/`, `docker-compose.yml`, CI, root configs | Wave 0 contracts + Pre-flight (`D:\opspilot`, portable pnpm, Docker mypy, secret scan, push) + Merged Wave 1 (`C -> D -> B -> A`) + REQ-001 CI update | Wave 1 integration verification & PDF gap audit | None |
| **Agent A (Web)** | `wave1/web` | `apps/web/` | React 19 + Vite + Tailwind v4 dark/light UI, `Inter`+`JetBrains Mono`, Firebase Google Sign-In, 6-box Email OTP, RBAC guards, all 10 screens against mocks with loading/empty/error states, 24 dark+light screenshots. Typecheck/lint/build PASS; Vitest: 5/5 files, 21/21 passed. | Done (merged) | None |
| **Agent B (API)** | `wave1/api` | `apps/api/` | Express 5 + Mongoose 9 + Zod v4 + BullMQ 6 + Socket.IO 4.8 API, strict env guard, Helmet/CORS/CSRF/NoSQL-sanitize, 15 Mongoose models + TTL + append-only `auditlogs`, Firebase + HMAC Email OTP (5m/5 attempts/15m lock/60s cooldown/5/hr), RBAC, hashed API keys, HMAC webhooks, idempotency, DLQ, Swagger UI, Socket.IO typed events. Tests: 9/9 files, 36/36 passed (isolated Mongo 7.0 + Redis 7.4). | Done (merged) | None |
| **Agent C (Data/ML & AI)** | `wave1/ai` | `apps/ai/`, `knowledge/`, ML/RAG scripts | Drain3 templates + spiking/new detectors, 4 anomaly detectors (z-score, IF, Prophet, LSTM CPU) + MLflow harness + promotion rule, dataset downloader (NAB/LogHub/danluu links), severity classifier + rules fallback, capacity forecast, heading chunking, Qdrant hybrid dense+BM25+RRF RAG + citations + untrusted framing, 6 runbooks + 3 postmortem refs, `ingest_knowledge.py`, `train_models.py`, `/internal/knowledge/search`. `ruff`: 0 errors. `pytest`: 35/35 passed. Real synthetic benchmark: z-score F1=0.5677 (baseline), IF F1=0.4116 (rejected), torch/prophet blocked locally by Windows App Control (run in Linux Docker). | Done (merged) | None (`REQ-001` filed for CI requirements.txt) |
| **Agent D (Platform/Eval)** | `wave1/platform` | `demo/`, `infra/`, `docker-compose.yml`, `scripts/seed.ts` | 4 OTel-instrumented microservices (`gateway`, `catalog`, `checkout`, `payment`), `loadgen`, Compose `demo` profile + `infra/` configs (OTel Collector, Prometheus + 6 alert rules, Alertmanager + HMAC relay helper, Loki 3.4, Tempo 2.7, Grafana 11.6 cross-linked datasources + dashboard), 4 chaos scenarios (`cpu_spike`, `memory_leak`, `bad_deploy`, `db_slowdown`), idempotent `[SEED]` `scripts/seed.ts`; live-verified all 4 scenarios & recovery (`0` baseline alerts, exact `7/7` firing alerts during chaos, `payment` RSS dropped `94.3 -> 25.05 MiB` on stop) | Done (merged) | None |
