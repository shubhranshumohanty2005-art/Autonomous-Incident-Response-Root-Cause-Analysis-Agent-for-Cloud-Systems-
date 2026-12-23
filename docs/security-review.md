# OpsPilot Security Review (`docs/security-review.md`)

> **Scope:** OWASP ASVS, OWASP API Security Top 10, and OWASP Top 10 for LLM Applications review of OpsPilot (`main` at Wave 3).
> **Note:** This is an engineering self-review — **NOT** an independent third-party penetration test. Do not treat OpsPilot as production-ready until an independent security review and an advise-only pilot are completed.

## Findings Summary

| ID | Severity | Category | File & Line | Finding | Fix / Status | Regression Test |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **SEC-01** | **High** | API3 / Info Disclosure | `apps/ai/app/main.py` (pre-Wave-3) | FastAPI's default `RequestValidationError` (HTTP 422) echoed raw request `input` fields, leaking submitted secrets (e.g. `nvapi-*` / `Bearer *` tokens inside malformed `/internal/investigate` bodies). | **FIXED in Wave 3:** Registered custom `_scrubbed_validation_error_handler` dropping `input` and passing `msg` through `redact_text()`. | `apps/ai/tests/test_internal_api.py::test_422_validation_error_does_not_echo_raw_secrets` |
| **SEC-02** | **High** | Secrets Hygiene | Local dev chat (out-of-repo) | Live credentials (`GROQ_API_KEY`, `NVIDIA_API_KEY`, Gmail app password, Atlas URI, Firebase Admin JSON) were shared during setup. Verified `0/10` real `.env` secrets exist in git history. | **ACTION REQUIRED (user):** Rotate all credentials pasted in chat after completing the demo; store production values in a secret manager. | Exact `.env` leak scan script (`0/10` hits across `git log -p --all`) |
| **SEC-03** | **Medium** | Eval Integrity / LLM09 | `eval/runner/baselines.py:186-278` | `weighted_heuristic` thresholds (`unavailable`/`gap`/`down`, `max_anomaly < 0.35`, `db >= 500`, `memory >= 75`) aligned too closely with synthetic `tune`/`test` fixtures, yielding a misleading `100%` Top-1. | **DOCUMENTED & TESTED:** Added 8 harder unseen `eval/scenarios/hard_holdout/` cases breaking those thresholds (Top-1 dropped to `83.3%`, FA rose to `100%`, Inc dropped to `0%`). Fixed `_call_live_ai` to invoke the real LangGraph agent. | `eval/reports/wave3_hard_holdout_baselines.md` |
| **SEC-04** | **Medium** | ASVS V2 (MFA) | `apps/api/src/modules/auth/` | Email OTP is not an approved NIST SP 800-63B-4 out-of-band MFA factor. | **MITIGATED:** Retained Google Sign-In + Email OTP for address verification/demo flow AND added RFC 6238 TOTP (AES-256-GCM encrypted at rest, ±1 drift, atomic replay block, 10 hashed single-use recovery codes) + rotating refresh-token families. | `apps/api/tests/wave2-auth-mfa.test.ts` |
| **SEC-05** | **Medium** | Docker / Network Isolation | `docker-compose.yml` | Local dev Compose binds services on a single bridge network; production requires separate Docker networks isolating `apps/executor` from `apps/api` and `apps/ai`. | **OPEN (Prod hardening):** Code-level boundary verified (`git grep "/_control/" apps/api/src apps/ai/app` shows zero calls; only `apps/executor` calls control URLs). Split Compose networks before production deployment. | `apps/executor/tests/executor.test.ts` |
| **SEC-06** | **Low** | Dependency Deprecations | `pnpm-lock.yaml` / `apps/ai/requirements.txt` | `recharts@2.15.4`, `mlflow-skinny` Pydantic v1 validators, and `starlette.testclient` `httpx` deprecation warnings noted. | **TRACKED:** No critical exploit observed; schedule upgrades in maintenance cycle. | `pnpm audit` / CI workflow |

## Controls Verified (OWASP ASVS / API Top 10 / LLM Top 10)

| Control Area | Verification Evidence | Result |
| :--- | :--- | :--- |
| **Broken Object Level Auth / Tenant Isolation (`orgId`)** | `apps/api/tests/wave2-security.test.ts` (cross-org `404`), `apps/ai/tests/test_multitenant_rag_and_drain3.py` (mandatory `org_id` filter in Qdrant + `delete_document`), live `/internal/knowledge/search` (`org-e2e` 2 citations vs `org-other` 0) | **PASS** |
| **Broken Auth, OTP Abuse & Session Fixation** | `apps/api/tests/auth.test.ts` (5m TTL, single-use, 5 attempts → 15m lock, 60s cooldown, 5/hr, constant-time HMAC, generic errors, prod blocks `console` transport), `wave2-auth-mfa.test.ts` (TOTP replay block, refresh-token reuse revokes family) | **PASS** |
| **CSRF, CORS, NoSQL Injection, Helmet, CSP** | `apps/api/tests/security.test.ts`, `apps/web/index.html` CSP `<meta>` (`script-src 'self'`), `apps/web/vite.config.ts` security headers | **PASS** |
| **Webhook Forgery & Replay** | `apps/api/tests/ingest.test.ts` (HMAC-SHA256 + timestamp replay window + Redis idempotency + scoped hashed `opsp_` API keys) | **PASS** |
| **Prompt Injection (LLM01) & XSS (LLM02)** | `apps/ai/tests/test_guardrails.py` (untrusted framing + poisoned RAG/diff blocking), `apps/web/src/tests/sanitizeMarkdown.test.tsx` (zero `dangerouslySetInnerHTML`, `<script>` & `javascript:` stripped) | **PASS** |
| **Secret & PII Leakage (LLM06)** | Shared canonical fixture `packages/shared/fixtures/redactor-cases.json` verified identically in Vitest (`8/8`) and pytest (`8/8`); `apps/api/src/lib/redaction.ts` reuses `@opspilot/shared`; FastAPI 422 echo scrubbed (`SEC-01`) | **PASS** |
| **Excessive Agency (LLM08)** | Investigation tools are strictly read-only; allow-listed PromQL templates only; `TypedActionParamsSchema` rejects `shell` & extra keys; only `apps/executor` calls `/_control/*` after 5m `actionHash`-bound approval, four-eyes (`ENFORCE_FOUR_EYES=true`), fresh TOTP, and kill-switch check | **PASS** |
| **Audit Integrity** | Append-only Mongoose middleware + SHA-256 hash chain (`prevHash -> entryHash`) + `verifyAuditChain` (`apps/api/tests/audit.test.ts`, `wave2-security.test.ts`) | **PASS** |
| **Ground-Truth Isolation** | `docker-compose.yml` never mounts `./eval` into `apps/ai` or any runtime container | **PASS** |
| **Chaos Safety** | All 8 `demo/chaos/*/start.(ps1|sh)` scripts require `OPSPILOT_DEMO_ONLY=1` and auto-revert after `MAX_CHAOS_SECONDS=300` | **PASS** |

## What Could Not Be Checked Locally
1. **Compiled Python security tools (`mypy`, `torch`, `prophet`):** Blocked locally on Windows host by Smart App Control DLL policies; run in Linux Docker (`python:3.11-slim`) or GitHub Actions CI.
2. **External penetration test & TLS/HSTS termination:** Local environment runs HTTP on `127.0.0.1`; TLS, HSTS, WAF rate limits, and cloud IAM policies must be verified in staging/production.
3. **Full network-level firewalling between Compose containers:** Verified in code and unit tests; multi-network production Compose / Kubernetes NetworkPolicy verification remains a Wave 3/staging step.
4. **Live container image vulnerability scanning (Trivy/Grype) & `gitleaks` binary:** Not installed on this laptop; configured in CI (`.github/workflows/ci.yml`).
