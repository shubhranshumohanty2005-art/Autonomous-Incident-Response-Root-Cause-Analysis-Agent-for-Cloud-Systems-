# OpsPilot Delivery Plan & Wave History (`docs/PLAN.md`)

## Wave Summary

| Wave | Goal | Status | Key Deliverables |
| :--- | :--- | :--- | :--- |
| **Wave 0** | Shared Contracts & Architecture | **Completed** | `packages/shared/` Zod v4 schemas, Socket.IO contracts, mock server, `docs/api/openapi.yaml`, `docs/architecture/`, `docs/security/`, CI skeleton |
| **Wave 1** | Core Platform Build | **Completed & Merged** (`wave-1`) | Web control-room (10 screens, dark/light, Vitest 21/21), Express 5 API (15 models, OTP, RBAC, HMAC, DLQ, Vitest 36/36), AI ML/RAG (Drain3, anomaly detectors, Qdrant hybrid RAG, pytest 35/35), Demo stack (4 OTel services, loadgen, Prometheus/Loki/Tempo/Grafana, 4 chaos scenarios live-verified) |
| **Wave 2** | PDF Hardening, Multi-Tenant Security, Multi-Agent RCA & Eval | **In Progress** (parallel branches `wave2/*`) | Multi-tenant `orgId` isolation, RFC 6238 TOTP + recovery + rotating refresh tokens, hash-chained audit, isolated `apps/executor`, redaction/injection guardrails, multi-agent investigator + critic, Ollama/Groq/NVIDIA/recorded LLM router, **32 replay eval scenarios** (10 tune / 22 test) + runner + real baseline report, chaos auto-revert + Toxiproxy + platform self-monitoring alerts, Playwright E2E suite, PDF governance docs |
| **Wave 3** | Live Integrated Pilot & Benchmark | **Planned** | Run full live integrated stack (`core` + `observability` + `demo` + `api` + `executor` + `ai` + `web`), execute `eval/runner/run_eval.py --run-live-ai` across `recorded`, `ollama`, `groq`, and `nvidia` (`multi_agent` vs `single_agent`, `rag on` vs `off`), compare real measured numbers against `wave2_baseline_report.md`, complete advise-only pilot |

## Wave 2 Acceptance Criteria (`wave2/platform`)
- [x] `eval/scenarios/` contains **32 validated replay scenarios** (`10` `tune/` + `22` `test/`) covering core faults, normal controls, misleading recent deploys, inconclusive/missing telemetry, dual-cause simultaneous faults, and adversarial prompt injection.
- [x] `eval/` is **never** mounted into `apps/ai` in `docker-compose.yml`.
- [x] `eval/runner/run_eval.py` implements `blame_latest_deploy`, `largest_anomaly`, and `weighted_heuristic` baselines plus optional live AI mode; computes exact measured metrics; writes JSON + Markdown report recording git SHA, prompt version, and honest provenance (zero fabricated LLM accuracy).
- [x] `demo/chaos/*/start.(ps1|sh)` enforce `OPSPILOT_DEMO_ONLY=1` guard and auto-revert safety timeout (`MAX_CHAOS_SECONDS=300`).
- [x] Optional `toxiproxy` and `ollama` Compose profiles configured (with CPU fallback & 16 GB RAM warning).
- [x] `infra/prometheus/platform_alerts.yml` monitors Collector, Loki, Tempo, Alertmanager, API 5xx, queue backlog, and DLQ.
- [x] Standalone Playwright E2E suite (`apps/web/tests/e2e/`) covers login/OTP, incident detail evidence/hypotheses, XSS non-execution, viewer RBAC guard, approval modal details, and postmortem Markdown download.
- [x] Governance & ops docs authored: `SPEC.md`, `DATA-MODEL.md`, `THREAT-MODEL.md`, `PLAN.md`, `OPERATIONS.md`, `RELEASE-CHECKLIST.md`.
- [ ] Wave 2 branch merge + CI verification + live Wave 3 benchmark run.
