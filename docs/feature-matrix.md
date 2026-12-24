# OpsPilot Feature Matrix (Canonical Source of Truth — Pre-Release Audit)

> Tracks every requirement from the original OpsPilot prompt. Updated only by Lead after real verification against the live stack with `VITE_USE_MOCKS=false`. Status values: `working`, `partial`, `not_built`.

| # | Area | Requirement | Owner | Contract / Endpoint | Pre-Swarm Status | Final Verified Status | Proof / Gap |
| ---: | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | Auth | Google Sign-In (Firebase) | Web + API | `POST /api/v1/auth/session` | `working` | `pending` | Live verified earlier |
| 2 | Auth | Email/Password Sign-In & Create Account | Web + API | Firebase Auth + `POST /api/v1/auth/session` | `partial` | `pending` | Requires Email/Password enabled in Firebase Console |
| 3 | Auth | 6-digit Email OTP (HMAC Redis, 5m TTL, 5 tries→15m lock, 60s cooldown, 5/hr) | API + Web | `POST /api/v1/auth/otp/{verify,resend}` | `working` | `pending` | Gmail SMTP live verified |
| 4 | Auth | Trusted device 7d (list & revoke) | API + Web | `GET/DELETE /api/v1/auth/trusted-devices` | `partial` | `pending` | Added in `7bf6d02`; verify UI in real browser |
| 5 | Auth | RFC 6238 TOTP setup/confirm/verify + 10 recovery codes | API + Web | `POST /api/v1/auth/totp/*` | `working` | `pending` | Unit tested; verify live |
| 6 | Auth | Refresh token rotation & logout revocation | API | `POST /api/v1/auth/{refresh,logout}` | `working` | `pending` | Unit tested; verify live |
| 7 | Auth | RBAC (`viewer`, `operator`/`responder`, `approver`, `admin`) server-side + Socket.IO | API + Web | Middleware + guards | `working` | `pending` | Audit hardcoded IDs/roles |
| 8 | Security | Multi-tenant `orgId` isolation (Mongo, Redis, BullMQ, Qdrant, Drain3) | API + AI | Verified session / API key | `working` | `pending` | Re-verify after changes |
| 9 | Security | Shared deterministic secret/PII redactor (TS ↔ Python parity) | Shared + API + AI | `packages/shared/fixtures/redactor-cases.json` | `working` | `pending` | CI green |
| 10 | Security | Prompt-injection `<untrusted_data>` framing + read-only agents | AI | `apps/ai/app/guardrails/injection.py` | `working` | `pending` | Re-verify on `unseen_v2` |
| 11 | Security | Append-only SHA-256 hash-chained audit log | API | `GET /api/v1/audit`, `/audit/verify` | `working` | `pending` | Live verified (`valid=true`) |
| 12 | Security | Machine ingestion: hashed API keys + HMAC-signed webhooks | API + Platform | `POST /api/v1/ingest/*`, `hmac-relay.mjs` | `working` | `pending` | Verify Alertmanager → incident |
| 13 | Ingestion | OTel Collector → Prometheus / Loki / Tempo | Platform | `docker-compose.yml`, `infra/` | `working` | `pending` | 10/10 targets up |
| 14 | Ingestion | Alert correlation (window, fingerprint, dependency graph) | API | `correlator.ts` | `working` | `pending` | Check hardcoded assumptions |
| 15 | Ingestion | BullMQ queues + workers + DLQ | API | `apps/api/src/server.ts`, `queues/` | `partial` | `pending` | Verify remediations worker executes real work or is wired cleanly |
| 16 | Dashboard | Landing page (`/`) dark/light, responsive, strict CSP | Web | `/` | `working` | `pending` | Verify zero hardcoded fake numbers |
| 17 | Dashboard | Overview KPIs (health, open incidents, MTTD, noise reduction) | Web + API | `GET /api/v1/overview` | `partial` | `pending` | Remove any static charts/numbers |
| 18 | Dashboard | Incidents list, detail, timeline, evidence, hypotheses, reinvestigate, resolve | Web + API | `/api/v1/incidents/*` | `partial` | `pending` | Verify reinvestigate & resolve live |
| 19 | Dashboard | Service Topology (blast radius from real config/traces) | Web + API | `GET /api/v1/topology` | `working` | `pending` | Verify zero canned layout/numbers |
| 20 | ML | Drain3 log templates + new/spiking template detection | AI | `apps/ai/app/ml/log_templates.py` | `working` | `pending` | Unit tested |
| 21 | ML | Anomaly detection (z-score, Isolation Forest, Prophet, LSTM AE) | AI | `apps/ai/app/ml/anomaly/` | `working` | `pending` | Note Windows Smart App Control DLL block for torch/prophet |
| 22 | ML | Severity/category classifier + capacity forecast | AI | `apps/ai/app/ml/{classifier,forecast}.py` | `working` | `pending` | Verify no hardcoded magic values presented as ML |
| 23 | LLM | Provider router (Groq fast, NVIDIA heavy, Ollama local, recorded backup), failover, retries, rate limit, cache, token budget | AI | `apps/ai/app/llm/` | `partial` | `pending` | Fix hardcoded model names / `code_change` fallback |
| 24 | Agents | LangGraph parallel fan-out (`logs`, `metrics`, `traces`, `code_change` → `knowledge` → `synthesizer` → `critic`) | AI | `apps/ai/app/agents/graph.py` | `partial` | `pending` | Fix `code_change` fallback, live tool wiring |
| 25 | Agents | Explicit `no_incident` verdict vs `inconclusive` (missing telemetry) | Shared + AI + Eval | `InvestigationVerdict` | `not_built` | `pending` | **Primary Wave 4 fix** |
| 26 | Agents | Action proposal: `rollback`, `restart`, `scale`, `feature_flag`, `none` from evidence | Shared + AI | `ProposedActionType` | `not_built` | `pending` | Previously only `rollback`/`restart` |
| 27 | RCA | Weighted ranking from traces + config (anomaly, onset, graph, deploy, log, similar) | AI | `apps/ai/app/rca/scoring.py` | `working` | `pending` | Tune strictly on `tune` split only |
| 28 | RAG | Qdrant hybrid search + reranking + clickable chunk citations + honest "no match" | AI + API + Web | `POST /api/v1/knowledge/search` | `partial` | `pending` | Verify zero canned results |
| 29 | Remediation | All 4 allow-listed actions (`restart`, `rollback`, `scale`, `feature_flag`) in Executor & Demo services | API + Executor + Platform | `/_control/*`, `/execute` | `partial` | `pending` | Verify all 4 actions end-to-end live |
| 30 | Remediation | Dry-run default, human approval, 5m expiry, SHA-256 `actionHash`, four-eyes, fresh TOTP, kill switch | API + Executor + Web | `/api/v1/actions/*` | `working` | `pending` | Verify live kill switch & all 4 actions |
| 31 | Chat | Read-only timezone-aware streaming chat with citations & incident context | API + AI + Web | `POST /api/v1/chat`, Socket `chat.token` | `partial` | `pending` | Verify zero canned replies, real streaming |
| 32 | Postmortem | Blameless draft generation, edit, Markdown export | AI + API + Web | `/api/v1/postmortems/*` | `working` | `pending` | Verify live edit + export |
| 33 | Eval | Replay runner strict schema (`extra='forbid'`), snake_case payload alignment, no hardcoded mappings | Platform + Eval | `eval/runner/run_eval.py` | `not_built` | `pending` | **Primary Wave 4 fix** |
| 34 | Eval | New unseen scenario split (`unseen_v2`, hidden from Worker C) | Platform | `eval/scenarios/unseen_v2/` | `not_built` | `pending` | Run once after code freeze |
| 35 | Eval | UI Evaluation page (trigger real run, ablations, real metrics) | Web + API | `/api/v1/eval/runs` | `partial` | `pending` | Remove hardcoded provider labels/defaults if any |
| 36 | Settings | Users/roles, API keys, TOTP, trusted devices, org privacy (`allowCloudLlm`), kill switch, audit verify | Web + API | `/settings` | `partial` | `pending` | Verify every button works live |
| 37 | Demo | 4 OTel services + loadgen + 4 chaos scripts (start/stop/ground_truth) | Platform | `demo/` | `working` | `pending` | Confirm all 4 control actions real |
| 38 | Release | MIT `LICENSE`, CI green, docs updated with verified `unseen_v2` numbers | Lead | `LICENSE`, `CHANGELOG.md`, `README.md` | `not_built` | `pending` | **Wait for approval before tagging `v1.0.0-demo`** |
