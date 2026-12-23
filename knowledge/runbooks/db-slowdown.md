---
id: rb-db-slowdown
title: Database Slowdown & Lock Contention
kind: runbook
services:
  - payment
  - catalog
  - checkout
tags:
  - database
  - slow-query
  - lock
  - index
  - latency
reference: false
source: opspilot-curated-runbook
---

# Database Slowdown & Lock Contention

## Symptoms

- Elevated read/write query latency across `catalog` or `payment`.
- Drain3 highlights new templates like `slow query detected`, `lock wait timeout exceeded`, or `deadlock found`.
- Error rates rise on write-heavy endpoints while static health endpoints (`/health/live`) remain 200 OK.
- Tempo traces show database span duration dominating (>80%) total request time.

## Immediate Triage

1. Compare read endpoints (`/browse` on `catalog`) vs write endpoints (`/checkout` -> `payment`) to narrow affected tables or query paths.
2. Check for recent deployments introducing N+1 queries, unindexed filters, or expanded transaction scopes.
3. Inspect connection pool utilization and lock queue depth. Avoid blindly scaling stateless API replicas when the database is already overloaded.

## Remediation Actions (Allow-Listed)

- **Rollback (`rollback`)**: Roll back the service release that introduced the offending query or schema-dependent code path.
- **Feature Flag (`feature_flag`)**: Enable read caching / degrade non-essential queries via feature flags to relieve database pressure.
- **Restart (`restart`)**: Restart affected service only if poisoned connections hold idle-in-transaction locks after DB mitigation.

## Verification & Exit Criteria

- Database span p95 duration returns below 80 ms.
- Lock wait timeouts and slow-query log spikes cease.
- Service error rates stay below 0.5% for 3 consecutive minutes.
