# OpsPilot Release & Production-Readiness Checklist (`docs/RELEASE-CHECKLIST.md`)

> [!IMPORTANT]
> **Advise-Only Pilot & Independent Security Review Gate**
> Do **NOT** declare OpsPilot "production-ready" or enable write remediations against live customer infrastructure until **both** of the following are completed:
> 1. An **advise-only pilot** (kill switch / executor writes disabled) has completed cleanly against real/staging telemetry with measured precision, false-alarm rate, and operator sign-off.
> 2. An **independent security review / penetration test** has verified tenant isolation, auth/MFA flows, prompt-injection defenses, executor boundaries, and secret handling.

## A. Pre-Demo Gate (Local / Hackathon / Stakeholder Demo)
- [ ] Clean git status; zero `.env` or secret files tracked (`git status`, secret scan clean).
- [ ] `docker compose --profile core --profile observability --profile demo config --quiet` exits `0`.
- [ ] `eval/` is confirmed **NOT** mounted into `apps/ai` or any runtime container.
- [ ] All 32 eval scenarios pass schema validation (`python eval/runner/run_eval.py --split all --validate-only`).
- [ ] Baseline eval report (`eval/reports/wave2_baseline_report.md`) matches latest git SHA and makes zero fabricated claims.
- [ ] Chaos scripts require `OPSPILOT_DEMO_ONLY=1` and auto-revert after `MAX_CHAOS_SECONDS=300`.
- [ ] Web, API, Executor, and AI unit tests + lint + typecheck + build pass.
- [ ] Mock banners (`[MOCK]`) clearly appear wherever fixture data is displayed.
- [ ] Playwright E2E suite passes (login/OTP, incident detail, XSS non-execution, viewer guard, approval modal, postmortem export).

## B. Advise-Only Staging Pilot Gate
- [ ] Live `NODE_ENV=production` configured; confirm `OTP_EMAIL_TRANSPORT=smtp` (console transport rejected at startup).
- [ ] TLS termination active, `COOKIE_SECURE=true`, strict `CORS_ORIGIN`, Helmet headers verified.
- [ ] Alertmanager webhooks signed via `hmac-relay.mjs` (or scoped `opsp_` API key); replay attack rejected.
- [ ] `apps/executor` runs in read-only / dry-run / kill-switch-ON mode throughout pilot window.
- [ ] Live multi-agent evaluation executed (`eval/runner/run_eval.py --run-live-ai --split test`) across configured providers; results archived under `eval/reports/` with git SHA and model version.
- [ ] `GET /api/v1/audit/verify` passes for every pilot tenant organization.
- [ ] Platform self-monitoring alerts (`platform_alerts.yml`) tested and routing to on-call channel.

## C. Production-Readiness Gate (Remediation Writes Enabled)
- [ ] **Advise-only pilot** signed off by SRE & Engineering leads.
- [ ] **Independent security review / penetration test** completed; all Critical/High findings remediated and re-tested.
- [ ] `ENFORCE_FOUR_EYES=true` (`requester !== approver`) verified in production config.
- [ ] Fresh RFC 6238 TOTP bound to `actionHash` required for all high-risk/production approvals.
- [ ] MongoDB Atlas automated backups + quarterly restore drill verified; Qdrant snapshot automation verified.
- [ ] Secrets stored in managed secret vault with rotation dates tracked per [OPERATIONS.md](OPERATIONS.md).
- [ ] Per-org `allowCloudLlm` privacy settings verified with legal/compliance for every onboarded tenant.
- [ ] Global kill switch tested live (toggle ON blocks pending actions immediately; toggle OFF audited).
- [ ] Rollback & incident contact runbook shared with on-call rotation.
