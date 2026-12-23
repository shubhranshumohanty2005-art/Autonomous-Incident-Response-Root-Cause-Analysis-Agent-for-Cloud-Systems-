---
id: rb-payment-latency
title: Payment Service High Latency & Connection Pool Exhaustion
kind: runbook
services:
  - payment
  - checkout
tags:
  - latency
  - database
  - connection-pool
  - retries
  - circuit-breaker
reference: false
source: opspilot-curated-runbook
---

# Payment Service High Latency & Connection Pool Exhaustion

## Symptoms

- `payment` p95 latency exceeds 1000 ms while request rate is normal or slightly elevated.
- Logs emit `connection_pool_exhausted`, `acquire_timeout`, or `slow_query_threshold_exceeded`.
- Downstream `checkout` accumulates open sockets and reports cascading 504 gateway timeouts.

## Immediate Triage

1. Confirm whether `payment` CPU is low/moderate while latency is high (classic wait/lock/pool saturation signature) versus pegged at 95%+ CPU (compute bottleneck).
2. Compare `payment` onset timestamp with `checkout` onset timestamp; `payment` leading indicates an upstream payment issue.
3. Inspect recent schema migrations, index drops, or pool size config changes on `payment`.
4. Check retry amplification from `checkout` callers — retries can triple effective database QPS during minor slowdowns.

## Remediation Actions (Allow-Listed)

- **Feature Flag (`feature_flag`)**: Enable circuit-breaking or shed non-critical fraud enrichment flags to reduce per-transaction latency.
- **Scale (`scale`)**: Scale `payment` only when DB connection pool headroom exists; scaling blindly with saturated DB connections worsens contention.
- **Rollback (`rollback`)**: Roll back `payment` to `previousSha` if latency correlates with a query or ORM release.
- **Restart (`restart`)**: Cycle wedged `payment` pods/containers if stale half-open connections remain after database recovery.

## Verification & Exit Criteria

- `payment` connection wait time returns below 50 ms.
- `payment` p95 latency returns below 250 ms and stays steady for 2 minutes.
- `checkout` timeout alerts resolve automatically.
