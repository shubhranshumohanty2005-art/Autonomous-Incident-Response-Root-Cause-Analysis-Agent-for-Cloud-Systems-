# Security Policy (`SECURITY.md`)

## Supported Versions

| Version | Status |
| :--- | :--- |
| `main` (pre-release `v1.0.0-demo`) | Active development — security fixes applied to `main` |

## Reporting a Vulnerability

**Do not open a public GitHub issue for security vulnerabilities.**

If you discover a vulnerability in OpsPilot (authentication bypass, tenant isolation gap, prompt injection leading to unauthorized tool/action invocation, secret leakage, executor boundary bypass, or dependency CVE):

1. Use GitHub's **Private Vulnerability Reporting** on this repository (`Security` tab → `Report a vulnerability`), or contact the repository maintainer directly.
2. Include:
   - Affected component (`apps/web`, `apps/api`, `apps/executor`, `apps/ai`, `packages/shared`, or `infra/`)
   - Minimal reproduction steps or proof of concept (never include real user credentials or production tokens)
   - Expected vs. actual behavior and estimated impact
3. We aim to acknowledge reports within **48 hours**, triage severity within **5 business days**, and publish a fix and advisory note once validated.

## Security Architecture Summary

OpsPilot is designed around defense-in-depth for autonomous incident response:

- **Strict Multi-Tenant Isolation:** Every database query, Redis cache key, BullMQ job, and Qdrant vector search is scoped by `orgId` taken from the verified session or hashed API key — never from the request body or query string.
- **Read-Only AI Agents:** LangGraph investigation agents have read-only tools only and treat logs, commit messages, runbooks, RAG chunks, and model output strictly as untrusted data.
- **Isolated Remediation Executor:** Only `apps/executor` can invoke allow-listed runtime control actions (`restart`, `rollback`, `scale`, `feature_flag`). No arbitrary shell execution is permitted.
- **Human-in-the-Loop Approvals:** High-risk and production actions require admin approval, four-eyes separation of duties (`requester !== approver`), and a fresh RFC 6238 TOTP code bound to `sha256(orgId + action + target + currentVersion + targetVersion)`.
- **Pre-Storage & Pre-LLM Redaction:** Secrets and PII are redacted using shared rules (`packages/shared/src/security/redact.ts` and `apps/ai/app/guardrails/redactor.py`, verified against `packages/shared/fixtures/redactor-cases.json`) before persistence, embedding, or LLM egress.
- **Append-Only Audit Hash Chain:** Logins, MFA/TOTP events, role changes, approvals, executions, and kill-switch toggles are recorded in a SHA-256 hash-chained audit log (`GET /api/v1/audit/verify`).

> [!IMPORTANT]
> OpsPilot has **not** yet completed an independent penetration test or advise-only production pilot. Do not connect it with write permissions to production customer infrastructure without completing the gates in [docs/RELEASE-CHECKLIST.md](docs/RELEASE-CHECKLIST.md).

## Credential Hygiene

- Never commit `.env` or Firebase Admin SDK JSON files.
- Rotate any API keys (`GROQ_API_KEY`, `NVIDIA_API_KEY`, `SMTP_PASS`, database URIs, internal tokens) immediately if ever exposed in logs, screenshots, or chat transcripts.
- CI scans every push with `gitleaks` (configured via [.gitleaks.toml](.gitleaks.toml)) and `pnpm audit --prod --audit-level=high`.
