---
id: rb-memory-leak-oom
title: Memory Leak & OOMKill Mitigation
kind: runbook
services:
  - catalog
  - checkout
  - payment
  - gateway
tags:
  - memory
  - oom
  - leak
  - heap
  - restart
  - rollback
reference: false
source: opspilot-curated-runbook
---

# Memory Leak & OOMKill Mitigation

## Symptoms

- Resident memory (RSS) grows monotonically over time without returning to baseline after GC or traffic dips.
- `MemoryLeak` Prometheus alert fires when memory utilization approaches 80–90% of container limit.
- Sudden process restarts with exit code `137` (`OOMKilled`) or `MemoryError` / `JavaScript heap out of memory` log templates.
- Forecasted capacity trend indicates limit breach within 15–60 minutes.

## Immediate Triage

1. Plot container memory usage against request rate over the last 2 hours. Linear growth independent of traffic indicates an unbounded cache, event listener leak, or retained response buffers.
2. Check if a recent deploy introduced caching, large in-memory aggregation, or disabled TTL eviction.
3. Capture current process metrics (`rss_bytes`, `heap_used`, GC pause time) before restarting so evidence is preserved.

## Remediation Actions (Allow-Listed)

- **Restart (`restart`)**: Safe short-term mitigation to reclaim leaked memory and prevent imminent `OOMKilled` crashes.
- **Rollback (`rollback`)**: If the monotonic leak began immediately after a deployment, roll back to `previousSha` after or instead of restart to stop recurrence.
- **Scale (`scale`)**: Temporarily spread request load across additional replicas to slow per-instance leak accumulation if rollback is blocked.

## Verification & Exit Criteria

- Memory RSS drops below 50% of container limit immediately after mitigation.
- 15-minute memory slope returns near zero (`< 1%` per 10 minutes at steady traffic).
- Zero `OOMKilled` or restart events occur during the observation window.
