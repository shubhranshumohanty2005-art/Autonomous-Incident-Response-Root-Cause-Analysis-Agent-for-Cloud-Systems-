---
id: rb-cpu-spike
title: CPU Spike & Compute Saturation
kind: runbook
services:
  - gateway
  - catalog
  - checkout
  - payment
tags:
  - cpu
  - throttling
  - saturation
  - scale
  - rollback
reference: false
source: opspilot-curated-runbook
---

# CPU Spike & Compute Saturation

## Symptoms

- `HighCPU` alert triggers when service CPU utilization exceeds 85% for over 2 minutes.
- Request queueing and p95 latency rise smoothly alongside CPU saturation.
- Thread pool / event loop lag spikes; health checks may briefly time out under starvation.

## Immediate Triage

1. Check request rate (RPS) first to distinguish organic traffic surge from a pathological hot loop or regex/serialization regression.
2. If RPS is flat while CPU jumped sharply, inspect recent deploys and feature flags (e.g., debug logging, expensive JSON serialization, unindexed in-memory scan).
3. Verify whether CPU throttling is isolated to one service or rippling through callers (`gateway -> catalog` / `checkout`).

## Remediation Actions (Allow-Listed)

- **Scale (`scale`)**: Add replicas immediately when traffic surge drives legitimate CPU saturation.
- **Rollback (`rollback`)**: Roll back to `previousSha` when CPU jumped after a deploy with unchanged RPS.
- **Feature Flag (`feature_flag`)**: Turn off CPU-heavy optional features (for example live recommendations or verbose tracing flags).
- **Restart (`restart`)**: Recover a runaway worker stuck in a busy spin loop if other instances remain healthy.

## Verification & Exit Criteria

- Service CPU utilization drops below 65% under steady load.
- p95 latency returns within SLO threshold.
- `HighCPU` alert clears and stays resolved for at least 3 minutes.
