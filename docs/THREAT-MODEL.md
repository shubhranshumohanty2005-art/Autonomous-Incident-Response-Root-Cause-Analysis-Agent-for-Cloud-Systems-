# OpsPilot Threat Model (`docs/THREAT-MODEL.md`)

## 1. Scope & Key Assets
1. **Tenant Telemetry & Incident Data** (`incidents`, `evidences`, `postmortems`, Qdrant chunks, chat history)
2. **Authentication Credentials & Keys** (Firebase tokens, Email OTPs, RFC 6238 TOTP secrets, recovery codes, rotating refresh tokens, `opsp_` API keys, HMAC webhook secrets, `INTERNAL_SERVICE_TOKEN`, `EXECUTOR_SERVICE_TOKEN`, LLM provider keys)
3. **Runtime Remediation Control Plane** (`apps/executor` and downstream service control endpoints)
4. **Audit Trail Integrity** (append-only SHA-256 hash-chained `auditlogs`)
5. **Evaluation Ground Truth** (`eval/scenarios/` — confidentiality prevents AI overfitting/cheating)

## 2. Threat Actors
- **Unauthenticated Internet Attacker:** Probing auth, OTP/TOTP endpoints, webhooks, or XSS vectors.
- **Malicious or Compromised Tenant User (`viewer` / `responder`):** Attempting privilege escalation, cross-tenant IDOR, or bypassing four-eyes approvals.
- **Indirect Prompt-Injection Attacker:** Controlling external log lines, git commit messages, alert annotations, or poisoned RAG documents.
- **Compromised Dependency / LLM Provider:** Attempting to exfiltrate secrets or induce unsafe remediation commands.
- **Accidental Insider:** Triggering chaos scripts against a wrong target or leaving chaos running indefinitely.

## 3. Abuse Cases, Mitigations & Verification Tests

| # | Abuse Case | Impact | Mitigations | Verifying Tests / Controls |
| :--- | :--- | :--- | :--- | :--- |
| 1 | **Cross-tenant data leak (IDOR / RAG bleed)** | Tenant A reads Tenant B incidents, actions, audit logs, or Qdrant runbooks | `orgId` taken strictly from verified session or hashed API key; never from body/query. Mandatory `org_id` filter in Qdrant `search()` & Drain3 `(org_id, service)` scope. Cross-org lookups return `404`. | `apps/api/tests/` cross-org `404` tests; `apps/ai/tests/` cross-org Qdrant isolation & vector delete tests |
| 2 | **Email OTP / TOTP brute force or replay** | Account takeover or unauthorized high-risk approval | CSPRNG 6-digit OTP stored as HMAC-SHA256 only (5m TTL, single-use, 5 attempts -> 15m lockout, 60s resend cooldown, 5/hr limit, `timingSafeEqual`). RFC 6238 TOTP encrypted AES-256-GCM at rest, `lastUsedStep` replay rejection, 10 single-use hashed recovery codes. Rotating refresh token family revokes entire family on reuse. | `apps/api/tests/` OTP & TOTP & refresh-family suites |
| 3 | **Forged or replayed webhook alert** | Alert storm, fake incidents, queue exhaustion | HMAC-SHA256 signature verification (`X-OpsPilot-Signature`) with timestamp replay window + constant-time verify; hashed `opsp_` API keys (SHA-256 + pepper); Redis idempotency dedup; BullMQ DLQ; rate limiters. | `apps/api/tests/` HMAC valid/invalid/expired replay, API key revoke, idempotency, DLQ tests |
| 4 | **Indirect prompt injection via logs, commits, or RAG** | Misdirected RCA, secret leakage, unauthorized action proposal | Strict untrusted-data framing; injection detector/sanitizer; allow-listed read-only tools only (no raw PromQL, no shell); LLM explains transparent weighted RCA score rather than inventing it; critic verifies real evidence IDs; UI renders all logs as plain text (no `dangerouslySetInnerHTML`). | `eval/scenarios/*/prompt_injection*`; `apps/ai/tests/` injection & poisoned RAG tests; `apps/web/tests/e2e/opspilot.spec.ts` XSS non-execution test |
| 5 | **Unsafe or unauthorized executor action** | Service outage, wrong target rollback, double-execution, self-approval | Investigation agents have zero write tools. Only isolated `apps/executor` mutates state using strict allow-list (`restart`, `rollback`, `scale`, `feature_flag`). Action bound to `sha256(orgId+action+target+currentVersion+targetVersion)`, 5m expiry, fresh TOTP for high-risk/prod, `requester !== approver` in prod, per-org + global kill switch, idempotency key, per-service lock, version-drift cancel, no auto-retry of alternate action. | `apps/api/tests/` approval & kill-switch tests; `apps/executor` allow-list, idempotency, drift & no-auto-retry tests; Playwright viewer guard & approval modal tests |
| 6 | **Secret / PII egress to logs, DB, Qdrant, or LLM** | Credential leak to cloud LLM or database dump | Deterministic redactor (`gsk_`, `nvapi-`, `AIza`, `sk-`, `opsp_`, `AKIA`, bearer/JWT, DB URIs, passwords, cookies, emails, phones, cards, custom org regexes) runs before DB save, embedding, logging, or LLM prompt. Per-org `allowCloudLlm=false` routes solely to local Ollama. | `apps/ai/tests/` redaction & `allow_cloud_llm=False` tests; `apps/api/tests/` pre-storage redaction tests |
| 7 | **Audit log tampering** | Attacker hides unauthorized approval or role escalation | Append-only Mongoose middleware blocks all updates/deletes; SHA-256 `prevHash -> entryHash` chain per `orgId`; admin `GET /api/v1/audit/verify`. | `apps/api/tests/` append-only & tampered-chain detection tests |
| 8 | **XSS in rendered log / evidence / Markdown export** | Session theft or UI spoofing | `httpOnly` + `SameSite=Strict` + `Secure` cookies; React automatic escaping; sanitized postmortem Markdown export; Helmet CSP/security headers. | `apps/web/tests/e2e/opspilot.spec.ts` XSS test |
| 9 | **Evaluation ground-truth leakage to `apps/ai`** | Inflated benchmark metrics | `docker-compose.yml` never mounts `./eval` into `apps/ai`; `eval/runner/run_eval.py` strips ground-truth keys before posting to `/internal/investigate`. | Compose config review & `eval/runner/run_eval.py` |
| 10 | **Runaway or mis-targeted chaos script** | Sustained local disruption or wrong environment targeted | Every `demo/chaos/*/start.(ps1|sh)` requires `OPSPILOT_DEMO_ONLY=1` and schedules auto-revert after `MAX_CHAOS_SECONDS=300`. | Chaos script static & dry-run guard checks |

## 4. Known Residual Risks & Pre-Production Requirements
- Local dev uses `OTP_EMAIL_TRANSPORT=console` (blocked unconditionally when `NODE_ENV=production`).
- Alertmanager does not natively sign HMAC-SHA256 webhooks; production deployments must terminate via `infra/alertmanager/hmac-relay.mjs` (or equivalent signed ingress proxy) or scoped API key auth.
- Independent third-party penetration test and security review are required before connecting OpsPilot to production customer workloads (see [RELEASE-CHECKLIST.md](RELEASE-CHECKLIST.md)).
