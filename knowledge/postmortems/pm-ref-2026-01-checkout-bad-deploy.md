---
id: pm-ref-2026-01-checkout-bad-deploy
title: "[REFERENCE EXAMPLE] Checkout Upstream Timeout Regression After Deploy"
kind: postmortem
services:
  - checkout
  - payment
  - gateway
tags:
  - deploy
  - rollback
  - timeout
  - reference-example
reference: true
source: opspilot-reference-example
---

# [REFERENCE EXAMPLE] Checkout Upstream Timeout Regression After Deploy

> **Notice:** This document is a synthetic reference postmortem example created strictly for OpsPilot local RAG testing and workflow illustration. It does NOT describe a real production outage.

## Summary

A `checkout` release reduced the upstream client timeout to `payment` while enabling aggressive synchronous retries. Checkout error rates jumped from 0.2% to 18.4% and p95 latency crossed 2,400 ms within 4 minutes of deployment.

## Timeline

- **T+00m:** Deployment `rev-bad-204` rolled out to `checkout` (previous: `rev-good-203`).
- **T+03m:** `payment` saw doubled RPS from client retries while healthy DB metrics remained normal.
- **T+04m:** `HighErrorRate` and `HighLatencyP95` alerts fired for `checkout` and `gateway`.
- **T+07m:** Investigation correlated onset order, deploy proximity, and new `payment_client_timeout` Drain3 log template.
- **T+09m:** Operator approved allow-listed `rollback` of `checkout` to `rev-good-203`.
- **T+11m:** Latency and error rates recovered to baseline (p95 190 ms, error rate 0.15%).

## Root Cause

The `checkout` client config lowered the timeout budget below normal p99 tail latency and added unjittered retries, amplifying load on `payment`.

## Lessons Learned

- Always pair retry policies with jittered backoff and strict circuit breakers.
- Enforce automated smoke latency assertions before advancing deploys.
- Keep `previousSha` verified and immediately roll-backable.
