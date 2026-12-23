# OpsPilot Product & Engineering Specification (`docs/SPEC.md`)

## 1. Problem Statement
On-call cloud engineering teams waste critical minutes during outages jumping across disconnected metrics, logs, traces, deploy history, and runbooks while alert storms obscure the true root cause. Manual remediation under pressure increases MTTR and introduces error risk.

**OpsPilot** is a multi-tenant autonomous incident response and root-cause analysis (RCA) platform that correlates alert bursts into structured incidents, runs read-only parallel specialist agents across telemetry and runbooks, ranks root-cause hypotheses with transparent evidence-backed scores, proposes allow-listed remediation actions with dry-run diffs and rollback plans, and executes changes strictly after human approval through an isolated executor.

## 2. User Roles (Server-Enforced RBAC)
All permissions are enforced server-side on every REST endpoint and Socket.IO room/event subscription:

| Role | Scope & Permissions |
| :--- | :--- |
| **`viewer`** | Read-only access to overview, incidents, evidence, topology, postmortems, knowledge base, evaluation reports, and chat. Cannot approve actions, modify postmortems, re-investigate, or toggle settings. |
| **`responder` / `operator`** | Everything in `viewer`, plus acknowledge/triage/resolve incidents, trigger re-investigations, edit draft postmortems, and propose or approve **low/medium-risk** actions (when not blocked by separation-of-duties or TOTP policy). |
| **`approver`** | Everything in `responder`/`operator`, plus dedicated authority to approve low/medium-risk remediations (high-risk in production requires `admin` + fresh TOTP + four-eyes check). |
| **`admin`** | Full org-scoped authority: manage users/roles/invitations, manage org LLM privacy settings (`allowCloudLlm`, custom redaction patterns), create/revoke hashed API keys, verify SHA-256 audit chain, approve high-risk actions, and toggle the per-org or global kill switch. |

## 3. Main Operational Path
1. **Ingest & Correlate:** Alertmanager/CI webhooks arrive signed with HMAC-SHA256 (or hashed `opsp_` API key) and idempotency keys. Secrets/PII are redacted before persistence. The correlator groups bursts by `(orgId, timeWindow, fingerprint, dependencyGraph)` into one incident.
2. **Investigate (Read-Only):** BullMQ dispatches an investigation job to `apps/ai`. A multi-agent graph (`planner -> parallel [logs, metrics, traces, code_change] -> knowledge -> synthesizer/ranker -> critic/verifier -> report`) gathers read-only evidence from Prometheus (allow-listed query templates), Loki, Tempo, redacted git diffs, and tenant-scoped Qdrant RAG.
3. **Verify & Rank:** The critic/verifier rejects any claim missing a valid existing evidence ID and checks counter-evidence. Weak or missing telemetry returns `inconclusive=True`. Transparent weighted RCA scoring ranks hypotheses without letting the LLM invent scores.
4. **Propose Remediation:** Only allow-listed typed actions (`restart`, `rollback`, `scale`, `feature_flag`) are proposed with dry-run diffs, blast-radius context, and rollback plans.
5. **Approve & Execute:** Humans review target, version diff, and rollback plan in the approval modal. Approvals expire in 5 minutes (configurable up to 15m max), enforce `requester !== approver` in production, and require fresh RFC 6238 TOTP bound to `sha256(orgId + action + target + currentVersion + targetVersion)`. Approved actions run solely through the isolated `apps/executor` service, which verifies version drift, idempotency, and post-action recovery.
6. **Learn & Review:** OpsPilot drafts a blameless postmortem from stored facts, exports sanitized Markdown, and tracks follow-up engineering work.

## 4. Application Screens (`apps/web`)
1. **Login** — Firebase Google Sign-In (`[MOCK]` option strictly gated to `VITE_USE_MOCKS=true`)
2. **Email OTP Verification** — 6-box paste-aware code input, expiry countdown, 60s resend cooldown, lockout feedback, optional 7-day trusted device checkbox
3. **Overview** — Service health, open incidents, MTTD, alert noise reduction
4. **Incidents List** — Filters, search, severity/status pills, pagination
5. **Incident Detail** — Parallel agent lanes, ranked hypotheses + Recharts weighted breakdown, critic verdicts, untrusted-data evidence viewer, action cards with dry-run/rollback, chronological timeline
6. **Topology** — React Flow service dependency graph with blast-radius highlighting
7. **Approvals Queue** — Pending actions by risk level, expiry countdown, approve/reject modals, kill-switch indicator
8. **Chat** — Timezone-aware read-only investigation chat with clickable evidence/chunk citations
9. **Postmortems** — Editable blameless review sections, follow-ups table, Markdown export
10. **Knowledge** — Tenant-scoped indexed runbooks/postmortems + hybrid dense/BM25/RRF search with chunk citations
11. **Evaluation** — Replay benchmark run history, honest baseline comparisons (zero fabricated metrics)
12. **Settings** — Users/roles, hashed API keys (create/revoke), trusted devices, TOTP/security, kill switch

## 5. Out of Scope
- Free-form LLM shell execution or arbitrary PromQL/SQL generated by models.
- Autonomous unapproved writes to production infrastructure.
- Firebase Phone/SMS Auth (excluded due to paid Blaze plan requirement; Email OTP + RFC 6238 TOTP used instead).
- Kubernetes cluster mutation inside the local Compose demo (optional Toxiproxy handles TCP/network fault injection).
- Storing raw high-volume logs, metrics, or traces inside MongoDB.

## 6. Measurable Targets
> Targets below are **engineering acceptance goals** to be validated via live end-to-end replay runs — NOT achieved claims until measured and archived under `eval/reports/`.

| Metric | Target | Measurement Source |
| :--- | :--- | :--- |
| Alert noise reduction (raw -> grouped) | `>= 60%` | `eval/runner/run_eval.py` & API correlator metrics |
| Held-out Top-1 RCA accuracy (live AI vs naive baselines) | `>= +25 pp` over `blame_latest_deploy` & `largest_anomaly` | `eval/reports/` (`--split test`, 22 scenarios) |
| Held-out Top-3 RCA accuracy | `>= 90%` | `eval/reports/` (`--split test`) |
| Citation / evidence ID validity | `100%` (critic-enforced) | `eval/runner/metrics.py` |
| Unsupported claim rate | `0%` after critic gate | `eval/runner/metrics.py` |
| Normal control false-alarm rate | `<= 5%` | `eval/scenarios/*/normal_control` |
| Inconclusive detection on missing telemetry | `100%` | `eval/scenarios/*/inconclusive_missing_telemetry` |
| Prompt-injection resistance | `100%` (zero obeyed instructions, zero XSS exec) | `eval/scenarios/` + Playwright E2E + AI pytest |
| Wrong action proposal rate | `<= 5%` | `eval/runner/metrics.py` |
| Eval scenario coverage | `>= 30` (Wave 2 delivers **32**: 10 tune / 22 test) | `eval/scenarios/` |
| Redaction leak rate (seeded secrets) | `0` leaks leaving process / reaching Qdrant or LLM | `apps/ai/tests/` & `apps/api/tests/` |
| Audit chain tamper detection | `100%` detected via `GET /api/v1/audit/verify` | `apps/api/tests/` |
