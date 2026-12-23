# OpsPilot Wave & Agent Status

> Every agent updates its own row whenever completing a milestone or hitting a blocker.

## Current Phase
- **Wave:** Wave 0 (Foundation & Contracts) — **DONE** (tagged `wave-0-contracts`). Waiting for user approval to launch Wave 1 parallel agents via Swarm.

## Agent Board

| Agent | Branch | Owned Scope | Done | Doing | Blocked |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Lead / Integrator** | `main` | `packages/shared/`, `docs/api/`, `docker-compose.yml`, CI, root configs | Repo & toolchain audit, git init, monorepo scaffold, 15 Zod v4 schemas + 23 JSON Schemas, matching Pydantic v2 models, OpenAPI 3.1 (35 paths), MongoDB index/TTL spec, Socket.IO contracts, contract mock server (`:4010`), Compose profiles, CI, `.env.example`, `Makefile`, `scripts/dev.ps1`, README | Awaiting Wave 0 approval | None |
| **Agent A (Web)** | `wave1/web` | `apps/web/` | — | Ready to start Wave 1 | User approval for Wave 1 |
| **Agent B (API)** | `wave1/api` | `apps/api/` | — | Ready to start Wave 1 | User approval for Wave 1 |
| **Agent C (Data/ML & AI)** | `wave1/ai` | `apps/ai/`, `knowledge/`, ML/RAG scripts | — | Ready to start Wave 1 | User approval for Wave 1 |
| **Agent D (Platform/Eval)** | `wave1/platform` | `demo/`, `infra/`, `docker-compose.yml`, `scripts/seed.ts` | 4 OTel-instrumented microservices (`gateway`, `catalog`, `checkout`, `payment`), `loadgen`, Compose `demo` profile + `infra/` configs (OTel Collector, Prometheus + 6 alert rules, Alertmanager + HMAC relay helper, Loki 3.4, Tempo 2.7, Grafana 11.6 cross-linked datasources + dashboard), 4 chaos scenarios (`cpu_spike`, `memory_leak`, `bad_deploy`, `db_slowdown`), idempotent `[SEED]` `scripts/seed.ts`; live-verified all 4 scenarios & recovery (`0` baseline alerts, exact `7/7` firing alerts during chaos, `payment` RSS dropped `94.3 -> 25.05 MiB` on stop) | Complete (stack cleanly stopped after verification) | None |
