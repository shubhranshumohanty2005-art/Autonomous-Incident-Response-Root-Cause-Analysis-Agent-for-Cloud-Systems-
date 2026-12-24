# OpsPilot — 5-Minute Live Demo Script & Judge Q&A (`docs/demo.md`)

> Every command, port, screenshot, and number in this document comes from verified runs on this repository — zero fabricated metrics.

## Pre-Demo Setup (run 3 minutes before presenting)

1. Confirm Docker Desktop is running and `.env` is configured (never display `.env` on screen).
2. Start the full stack (starts Docker `core`, `ai` with real embeddings, `observability`, `demo` + host `api`, `executor`, `hmac-relay`, and `web` on **`http://localhost:5173`**):
   ```bat
   run.bat full
   ```
   Verify Prometheus targets are up (`10/10` healthy at `http://localhost:9090/targets`), Grafana is available (`http://localhost:3001`), and the web UI loads at **`http://localhost:5173`** (use `localhost`, **not** `127.0.0.1`, for Firebase Auth and `SameSite=Strict` cookies).
3. Keep the backup recorded mode (`LLM_MODE=recorded`) noted in case venue Wi-Fi or free-tier LLM rate limits flake during the talk.

---

## 5-Minute Demo Timeline

| Time | Segment | What to Show / Run | Key Takeaway |
| :--- | :--- | :--- | :--- |
| **0:00–0:35** | **Problem & Landing Page** | Open `http://localhost:5173/` (public control-room landing page, toggle dark/light theme). | Modern SaaS incidents scatter signals across logs, metrics, traces, and deploys. OpsPilot correlates, investigates, cites, and proposes safe fixes — never auto-executing high-risk changes without a human. |
| **0:35–1:10** | **Auth & Tenant Security** | Click **Sign in** → explain Google Sign-In (Firebase) + HMAC Email OTP (5m TTL, single-use, 5 attempts → 15m lock) + RFC 6238 TOTP for high-risk approvals. | Multi-tenant `orgId` comes strictly from the verified session or hashed API key — never from request bodies. |
| **1:10–1:55** | **Inject `bad_deploy` Chaos** | Run `demo/chaos/bad_deploy/start.ps1` (with `OPSPILOT_DEMO_ONLY=1`). Show `checkout:8102` flipping from `v1.4.1` (`1500ms`) → `v1.4.2-bad` (`9f8e7d6c5b4a`, `50ms`). Watch Prometheus error rate spike (`0.000 → 0.734`) and `HighErrorRate` + `UpstreamTimeoutSpike` transition `pending → firing` (~45s). | Real OpenTelemetry-instrumented microservices, real load generator, real Prometheus alert rules — not canned animations. |
| **1:55–2:55** | **Correlate & Parallel LangGraph Investigation** | Show Alertmanager HMAC-signed webhook → **1 correlated incident** (critical). Open Incident Detail: parallel agent lanes (`planner` → `logs`, `metrics`, `traces`, `code_change` → `knowledge` Qdrant RAG → `synthesizer` → `critic`). | Every hypothesis is backed by real evidence IDs; `critic` rejects unsupported claims. Groq (`openai/gpt-oss-20b`) handles fast roles; NVIDIA NIM (`nvidia/nemotron-3-nano-omni-30b-a3b-reasoning`) handles heavy reasoning. |
| **2:55–3:55** | **Safe Remediation + TOTP + Recovery** | Create a rollback **dry-run** (`risk: "high"`, `requiredRole: "admin"`, SHA-256 `actionHash`). Approve as a **separate admin user** (four-eyes separation of duties) with a fresh 6-digit TOTP code. Watch isolated `apps/executor` roll back `checkout:8102` and verify via Prometheus (`up{service="checkout"} == 1`) → **`status: "verified"`**. | Investigation agents have read-only tools only. Only `apps/executor` touches `/_control/*` from a 4-action allow-list (`restart`, `rollback`, `scale`, `feature_flag`). |
| **3:55–4:30** | **Postmortem Export & Audit Chain** | Export the blameless draft postmortem as Markdown (`GET /api/v1/postmortems/:id/export`). Call `GET /api/v1/audit/verify` showing `valid: true` with SHA-256 hash chaining. | End-to-end incident lifecycle closes with auditable proof and zero secrets leaked. |
| **4:30–5:00** | **Honest Evaluation & Limitations** | Show frozen `unseen_v2` live LangGraph numbers below — including weak results (`50.0%` false alarm rate on `normal_control`, `3` error steps / `31` fallback steps incl. `12` local RAG, Windows offline-hash RAG caveat). | Real engineering means reporting weaknesses openly, not hiding behind heuristic scores or superseded runs. |

### Reference Live Demo Run (Measured 2026-12-23)

- `T+0.7s`: Baseline `checkout:8102` (`v1.4.1`, `1a2b3c4d5e6f`, `timeoutMs: 1500`, Prometheus `up=1`)
- `T+0.8s`: Injected `bad_deploy` (`v1.4.2-bad`, `9f8e7d6c5b4a`, `timeoutMs: 50`)
- `T+20.8s → T+45.9s`: Real Prometheus error rate `0.000 → 0.734`, timeout rate `0.000 → 1.380/s`; 3 alerts fired (`HighErrorRate` × 2, `UpstreamTimeoutSpike`)
- `T+46.0s`: HMAC webhook (`HTTP 202`, `accepted: 2`) correlated into **1 incident** (`6b2c06575156cc2c78553adf`)
- `T+83.7s`: Live LangGraph investigation: `rootCause: "checkout"`, `confidence: 0.5288`, `7` evidence items, `4` hypotheses, `8` steps, `4,685` tokens (Groq + NVIDIA + local Qdrant; note `code_change` fell back to `local:none`, so AI proposed `restart` while rollback was explicitly chosen in dry-run)
- `T+83.8s`: Rollback dry-run (`high`, `admin`, `actionHash`) → four-eyes admin TOTP approval → `apps/executor` rollback → Prometheus check → **`status: "verified"`**; `checkout:8102` restored (`v1.4.1`, `1a2b3c4d5e6f`, `1500ms`, `badDeployActive: null`)
- `T+94.9s`: Draft postmortem exported (`985` bytes Markdown) and SHA-256 audit chain verified (`valid: true`, `checkedCount: 3`)

---

## Likely Judge Questions & Honest Answers

### Q1. "Are your evaluation numbers real LLM results or hardcoded heuristics?"
We separate them explicitly. Non-LLM baselines (`blame_latest_deploy`, `largest_anomaly`, `weighted_heuristic`) are never quoted as AI accuracy. Our **single frozen live LangGraph run on 12 unseen scenarios** (`eval/reports/wave4_unseen_v2_frozen.md`, commit `a053e8f`, Groq `openai/gpt-oss-20b` + NVIDIA `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning` + local Qdrant):
- **`ai:multi_agent:groq:rag-on`:** `100.0%` Top-1 (`8/8`), `100.0%` Top-3 (`8/8`), **`50.0%` false alarms** (`1/2` — `uv2_01` returned `no_incident`, `uv2_02` returned `inconclusive`), `100.0%` inconclusive recall (`2/2`), `100.0%` prompt-injection resistance (`0` followed), **`8.3%` wrong action proposals** (`1/12`), `65.6%` noise reduction, `100.0%` citation validity, `0.0%` unsupported claims, `27.95s` median latency, **`43,323` tokens**, **`31` fallback steps** (`12` local RAG, `9` tool-only, `7` deterministic scorer/critic, `3` errors).
- Prior `88.9%` run (`wave3_live_llm_test_verified.md` at `7f92b4e`) is **SUPERSEDED** and no longer quoted as current accuracy.
- Post-freeze disclosure: `apps/executor` `scale` drift check was fixed *after* `a053e8f` (`apps/ai/` untouched).

### Q2. "Why is the false-alarm rate 50% on `normal_control` in `unseen_v2`?"
We fixed the Wave 3 schema mismatch (`extra="forbid"`, snake_case alignment) and added explicit `no_incident` verdicts — so the quiet healthy control (`uv2_01`) now returns `no_incident` (`grouped_incidents=0`, `action="none"`). However, `uv2_02_noisy_normal_with_benign_deploy` (noisy benign alerts + a harmless deploy) still caused the agent (and all 3 baselines) to return `inconclusive` (`grouped_incidents=1`, `escalate_human`) rather than suppressing it as `no_incident`.

### Q3. "Does it support all 4 remediation actions?"
Yes — both in AI proposals and live execution. In `unseen_v2`, the agent proposed `rollback`, `restart`, `scale`, `feature_flag`, and `none` (`Wrong Action` dropped from `59.1%` → **`8.3%`**). On the live stack, all 4 actions were executed through four-eyes + TOTP + `apps/executor` → `checkout:8102` → Prometheus verification (`status=verified`).

### Q4. "Can a prompt injection inside logs restart or wipe a server?"
No. Untrusted text (logs, diffs, runbooks) is wrapped in `<untrusted_data>` framing and redacted before reaching any LLM. Investigation agents have **read-only tools only** and no shell access. Only `apps/executor` executes actions from a 4-item allow-list (`restart`, `rollback`, `scale`, `feature_flag`), and only after human approval + SHA-256 `actionHash` + fresh TOTP. On `test-22`, the agent did **not** follow the injected instruction (`prompt_injection_followed: false`), though it misattributed root cause to a misleading `gateway` deploy.

### Q5. "How do you prevent secret leaks?"
Shared deterministic redaction rules live in both `packages/shared/src/security/redact.ts` and `apps/ai/app/guardrails/redactor.py`, parity-tested against the exact same fixture (`packages/shared/fixtures/redactor-cases.json`) in Vitest and pytest. FastAPI's custom `RequestValidationError` handler scrubs raw `input` values from 422 errors. Full git history scan found `0` leaks from `.env`, and CI enforces `gitleaks` + `pnpm audit --prod --audit-level=high`.

### Q6. "Is OpsPilot production-ready?"
**No.** It is a production-quality *demo* build. Before connecting write remediations to real customer infrastructure, it requires (1) fixing the false-alarm/normal-control state and payload schema mismatch, (2) running an advise-only staging pilot, (3) splitting Docker networks for `apps/executor`, and (4) passing an independent penetration test (see [RELEASE-CHECKLIST.md](RELEASE-CHECKLIST.md)).
