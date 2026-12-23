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
| **Agent C (Data/ML & AI)** | `wave1/ai` | `apps/ai/`, `knowledge/`, ML/RAG scripts | Drain3 templates + spiking/new detectors, 4 anomaly detectors (z-score, IF, Prophet, LSTM CPU) + MLflow harness + promotion rule, dataset downloader (NAB/LogHub/danluu links), severity classifier + rules fallback, capacity forecast, heading chunking, Qdrant hybrid dense+BM25+RRF RAG + citations + untrusted framing, 6 runbooks + 3 postmortem refs, `ingest_knowledge.py`, `train_models.py`, `/internal/knowledge/search`. `ruff`: 0 errors. `pytest`: 35/35 passed. Real synthetic benchmark: z-score F1=0.5677 (baseline), IF F1=0.4116 (rejected), torch/prophet blocked locally by Windows App Control (run in Linux Docker). | Done (awaiting merge) | None (`REQ-001` filed for CI requirements.txt) |
| **Agent D (Platform/Eval)** | `wave1/platform` | `demo/`, `infra/`, `eval/`, `scripts/seed*` | — | Ready to start Wave 1 | User approval for Wave 1 |
