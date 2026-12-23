# OpsPilot Operations Runbook (`docs/OPERATIONS.md`)

## 1. Local & Staging Deployment (Docker Compose)
Profiles keep laptop RAM usage bounded (`core + observability + demo` = **4160 MiB**):

```powershell
# Validate compose configuration
docker compose --profile core --profile observability --profile demo config --quiet

# Start core data stores + observability + demo stack
docker compose --profile core --profile observability --profile demo up -d --build

# Optional: Toxiproxy network/DB fault injection (no K8s needed)
docker compose --profile toxiproxy up -d

# Optional: Local CPU-fallback Ollama (16 GB RAM warning: <=3B quantized models only!)
docker compose --profile ollama up -d
```

- **Production TLS:** Terminate TLS 1.2+/1.3 at a reverse proxy or load balancer (e.g., Caddy, Nginx, ALB, Cloudflare) forwarding to `apps/api` and `apps/web`. Set `COOKIE_SECURE=true`, strict `CORS_ORIGIN`, and HSTS headers via Helmet.
- **Network Isolation:** Keep `mongo`, `redis`, `qdrant`, `apps/ai`, and `apps/executor` on private/internal networks with **zero** public ingress. Never mount `./eval` into `apps/ai`.
- **Production Startup Guard:** `NODE_ENV=production` unconditionally refuses to start if `OTP_EMAIL_TRANSPORT=console`.

## 2. Secrets Management & Rotation Schedule
Store secrets exclusively in your secret manager / CI environment — never in git or `.env` commits.

| Secret | Rotation Cadence | Rotation Procedure |
| :--- | :--- | :--- |
| `INTERNAL_SERVICE_TOKEN` (API <-> AI) | Every 90 days | Dual-window rollout: update `apps/ai` & `apps/api`, restart, verify `/health/ready`, revoke old token |
| `EXECUTOR_SERVICE_TOKEN` (API <-> Executor) | Every 90 days | Rotate on `apps/executor` then `apps/api`; test dry-run health |
| `WEBHOOK_HMAC_SECRET` | Every 90 days | Update signing relay (`hmac-relay.mjs`) and API secret together |
| `OTP_HMAC_SECRET` / `API_KEY_PEPPER` | Every 180 days (or immediately on incident) | Rotating `API_KEY_PEPPER` requires re-issuing `opsp_` keys; announce maintenance window |
| `TOTP_ENCRYPTION_KEY` (AES-256-GCM) | Yearly / versioned envelope | Re-encrypt `users.totpSecret` with new key version before retiring old key |
| `GROQ_API_KEY` / `NVIDIA_API_KEY` | Every 90 days | Issue replacement key in provider console, update `apps/ai` env, verify `scripts/list_models.py`, revoke old key |
| `SMTP_PASS` (Gmail App Password) | Every 90–180 days | Generate new App Password, update API secret, send test OTP |

## 3. MongoDB Atlas Backups & Restore Verification
- Enable continuous point-in-time recovery (PITR) or automated daily snapshots with >= 30-day retention and cross-region copy for production clusters.
- **Restore drill (quarterly):** Restore latest snapshot to an isolated staging cluster, verify record counts across `organizations`, `incidents`, `actions`, and run `GET /api/v1/audit/verify` for every tenant to confirm SHA-256 audit chain integrity.
- **Qdrant Backups:** Schedule periodic collection snapshots alongside MongoDB backups; documents can also be rebuilt cleanly from `knowledgedocs` + `scripts/ingest_knowledge.py`.
- **Redis:** Ephemeral session/rate-limit/queue cache with AOF enabled locally; back up queue metrics, never treat Redis as source of truth for incidents or audit records.

## 4. Retention & Storage Policy
- MongoDB TTLs: `alerts` (30d), `agentsteps` (60d), `evidences` (90d), `deployments` (90d), `chatmessages` (90d), `invitations` (48h). `auditlogs` has **no TTL** (archive cold entries externally without breaking chain anchors).
- Prometheus local demo TSDB: `7d`. Production observability backends should enforce lifecycle policies (e.g., 30d logs, 14–30d traces, 30–90d metrics).

## 5. Platform Self-Monitoring Alerts (`infra/prometheus/platform_alerts.yml`)
- `OtelCollectorDown`: Check container health & `otel-collector` logs; verify port `4317`/`4318`.
- `LokiUnreachable` / `TempoUnreachable`: Investigate disk space/OOM; note `apps/ai` automatically marks investigations `inconclusive=True` when corroborating telemetry is missing.
- `AlertmanagerDown`: Check Alertmanager config & HMAC relay connectivity.
- `OpsPilotApiHigh5xx`: Inspect correlated Pino logs (redacted) by request ID; check Mongo/Redis `/health/ready`.
- `OpsPilotQueueBacklogHigh` / `OpsPilotDlqNonEmpty`: Inspect BullMQ worker health, provider `Retry-After` / circuit-breaker state, and replay DLQ jobs only after fixing root cause.

## 6. Operational Incident Handling & Kill Switch
1. **Immediate Containment:** Admins toggle the **per-org or global kill switch** (Settings UI or API/env) to block all automated/pending action executions immediately.
2. **Chaos Containment:** Run `demo/chaos/<scenario>/stop.ps1` (or `stop.sh`). Safety auto-revert triggers automatically after `MAX_CHAOS_SECONDS` (default `300s`).
3. **Suspected Credential Leak:** Rotate affected secret immediately (Section 2), revoke impacted `opsp_` API keys and refresh-token families, verify `GET /api/v1/audit/verify`, and document a blameless postmortem.
