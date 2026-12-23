---
id: pm-ref-2026-02-payment-pool-exhaustion
title: "[REFERENCE EXAMPLE] Payment Database Slowdown & Pool Saturation"
kind: postmortem
services:
  - payment
  - checkout
tags:
  - database
  - slow-query
  - connection-pool
  - reference-example
reference: true
source: opspilot-reference-example
---

# [REFERENCE EXAMPLE] Payment Database Slowdown & Pool Saturation

> **Notice:** This document is a synthetic reference postmortem example created strictly for OpsPilot local RAG testing and workflow illustration. It does NOT describe a real production outage.

## Summary

Following a period of increased checkout volume, an unindexed reconciliation lookup on `payment` held database connections for >3 seconds, exhausting the shared connection pool and stalling `checkout`.

## Timeline

- **T+00m:** `payment` slow query logs spiked; pool wait queue hit saturation.
- **T+02m:** `HighLatencyP95` fired on `payment`, followed 45 seconds later by `checkout` timeout alerts.
- **T+06m:** Feature flag disabling inline reconciliation enrichment was toggled off.
- **T+08m:** Connection pool drained and p95 latency returned to 165 ms.

## Root Cause

An optional synchronous query ran inside the main payment transaction path without a covering index or query timeout.

## Lessons Learned

- Isolate non-critical reconciliation work onto asynchronous queues.
- Set explicit statement timeouts and per-pool circuit breakers.
- Monitor database wait duration separately from CPU utilization.
