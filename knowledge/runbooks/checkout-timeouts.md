---
id: rb-checkout-timeouts
title: Checkout Service Timeouts & Upstream Failures
kind: runbook
services:
  - checkout
  - payment
  - gateway
tags:
  - timeout
  - latency
  - upstream
  - payment
  - rollback
reference: false
source: opspilot-curated-runbook
---

# Checkout Service Timeouts & Upstream Failures

## Symptoms

- `checkout` HTTP 502/504 error rate exceeds 2% over a 5-minute window.
- `checkout` p95 latency climbs past 1500 ms (normal baseline: 120–280 ms).
- Structured logs show `upstream_timeout`, `deadline_exceeded`, or `payment client timeout after 3000ms`.
- Distributed traces show `gateway -> checkout` spans blocking on `checkout -> payment` child spans or retry storms.

## Immediate Triage

1. Check recent deployments on `checkout` and `payment` within the last 60 minutes. Compare `commitSha` against `previousSha`.
2. Inspect Prometheus alert firing history for `HighLatencyP95` and `HighErrorRate` to determine whether `payment` degraded first (root cause) or `checkout` timed out first (bad deploy / tight timeout config).
3. Query Loki for new or spiking Drain3 log templates in `checkout` and `payment` around incident onset.
4. Check Tempo trace waterfalls for amplified retries (`retry_count > 1`) between `checkout` and `payment`.

## Common Root Causes

### Bad Deployment Regression on Checkout

A recent `checkout` deploy reduced the upstream HTTP timeout, introduced synchronous blocking I/O, or enabled an unguarded retry loop. If onset aligns within 15 minutes of a `checkout` deployment and `payment` healthy latency is unchanged, prioritize rolling back `checkout`.

### Payment Service Latency Propagation

`payment` database lock contention or connection pool exhaustion stalls `checkout` worker threads. Rolling back `checkout` alone will not clear upstream saturation.

### Feature Flag Regression

An experimental checkout pricing or fraud-check flag increases external call latency. Disabling the flag immediately sheds latency without a full deployment rollback.

## Remediation Actions (Allow-Listed)

- **Rollback (`rollback`)**: If a `checkout` deployment correlates with onset, roll back `checkout` to `previousSha`.
- **Feature Flag (`feature_flag`)**: If a risky flag (for example `fraud_strict_mode` or `sync_receipt_generation`) was recently enabled, toggle it off.
- **Restart (`restart`)**: Only if worker pools are wedged after upstream recovery and rollback/flag toggle is inapplicable.
- **Scale (`scale`)**: Temporarily increase `checkout` replicas (up to configured cap) when healthy traffic spikes saturate workers.

## Verification & Exit Criteria

- `checkout` p95 latency returns below 400 ms for at least 3 consecutive scrape intervals (90 seconds).
- Error rate drops below 0.5% on both `gateway -> checkout` and `checkout -> payment`.
- No new `upstream_timeout` log spikes appear in Loki.
