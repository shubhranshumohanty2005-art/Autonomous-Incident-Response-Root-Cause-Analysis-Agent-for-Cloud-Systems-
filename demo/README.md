# OpsPilot Local Demo & Chaos Stack

Self-contained OpenTelemetry-instrumented microservices, synthetic traffic generator, and four deterministic chaos scenarios designed for a 16 GB RAM laptop (no GPU).

## Service Topology & Ports

| Service | Port | Dependencies | Memory Limit |
| :--- | :--- | :--- | :--- |
| `gateway` | `127.0.0.1:8100` | `catalog`, `checkout` | `128m` |
| `catalog` | `127.0.0.1:8101` | — | `128m` |
| `checkout` | `127.0.0.1:8102` | `payment` | `128m` |
| `payment` | `127.0.0.1:8103` | — | `128m` |
| `loadgen` | — | `gateway` | `64m` |

Observability stack memory limits: `otel-collector` (`256m`), `prometheus` (`512m`), `alertmanager` (`128m`), `loki` (`512m`), `tempo` (`512m`), `grafana` (`384m`). Total (`observability` + `demo`): **2880 MiB**. Combined with `core` (`1280m`): **4160 MiB (~4.06 GiB)**.

## Start & Stop

```powershell
# Start observability + demo stack
docker compose --profile observability --profile demo up -d --build

# Start everything (including core data stores)
docker compose --profile core --profile observability --profile demo up -d --build

# Clean shutdown (keeps volumes; add -v to reset data)
docker compose --profile core --profile observability --profile demo down
```

## Safe Local Demo Control Endpoints

All control endpoints are demo-only and optionally guarded by `X-Demo-Control-Token` when `DEMO_CONTROL_TOKEN` is set:

- `GET /_control/status`
- `POST /_control/chaos`
- `POST /_control/rollback`
- `POST /_control/restart`
- `POST /_control/feature-flag`
- `POST /_control/scale`

## Chaos Scenarios

> **Safety Guard & Auto-Revert (Wave 2):** Every `start.ps1` / `start.sh` script refuses to run unless `OPSPILOT_DEMO_ONLY=1` is set in your environment, and schedules an automatic revert after `MAX_CHAOS_SECONDS` (default `300` seconds). Pass `MAX_CHAOS_SECONDS=0` only when explicitly managing stop timing manually.

- `demo/chaos/cpu_spike/` — Sustained worker CPU burn on `catalog` -> `HighCPU`
- `demo/chaos/memory_leak/` — Capped memory growth on `payment` -> `MemoryLeak`
- `demo/chaos/bad_deploy/` — Deploy `9f8e7d6c5b4a` (`v1.4.2-bad`) lowers `checkout` payment timeout to `50ms` -> `UpstreamTimeoutSpike` + `HighErrorRate`
- `demo/chaos/db_slowdown/` — Slow catalog DB queries (`1100ms+`) -> `HighLatencyP95`

Each folder provides `start.ps1`, `start.sh`, `stop.ps1`, `stop.sh`, and `ground_truth.json`.

```powershell
$env:OPSPILOT_DEMO_ONLY = "1"
$env:MAX_CHAOS_SECONDS = "180"
./demo/chaos/bad_deploy/start.ps1
# Revert early if desired:
./demo/chaos/bad_deploy/stop.ps1
```

### Optional Profiles (`toxiproxy` & `ollama`)

- **Toxiproxy (`--profile toxiproxy`)**: Inject realistic TCP/HTTP latency (`18101`/`18102`/`18103`, admin API `127.0.0.1:8474`) without Kubernetes.
- **Ollama (`--profile ollama`)**: Local CPU-fallback LLM server (`127.0.0.1:11434`). **16 GB RAM warning:** keep quantized models `<= 3B` (`qwen2.5:3b` / `llama3.2:3b`) when running alongside the full stack.

## Alertmanager HMAC Signing Relay (Optional)

Alertmanager does not natively sign webhooks with HMAC-SHA256. To test signed ingestion against `apps/api`:

```powershell
$env:WEBHOOK_HMAC_SECRET = "your-local-secret"
node infra/alertmanager/hmac-relay.mjs
```
