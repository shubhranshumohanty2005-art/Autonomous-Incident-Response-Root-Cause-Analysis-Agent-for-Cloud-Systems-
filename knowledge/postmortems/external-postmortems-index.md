---
id: pm-external-danluu-index
title: Curated External Postmortems Reading Index (danluu/post-mortems)
kind: postmortem
services:
  - gateway
  - catalog
  - checkout
  - payment
tags:
  - external
  - postmortems
  - references
  - danluu
reference: true
source: https://github.com/danluu/post-mortems
---

# Curated External Postmortems Reading Index

> **License & Attribution Notice:** External incident reports linked below are maintained by their original authors and indexed by the community repository [danluu/post-mortems](https://github.com/danluu/post-mortems). OpsPilot stores only curated metadata links — no third-party postmortem text is copied into this repository.

## Repository

- **danluu/post-mortems:** https://github.com/danluu/post-mortems (curated list of public engineering postmortems covering outages, cascading retries, bad deploys, memory leaks, DNS/routing, and database incidents).

## Recommended Topics for OpsPilot Benchmarking

- **Bad deploys & configuration rollouts:** Investigate onset order relative to deployment timestamps and fast rollback mechanics.
- **Retry storms & cascading timeouts:** Compare upstream dependency failure propagation against local saturation.
- **Database locks & pool exhaustion:** Distinguish wait-time latency spikes from CPU bottlenecks.
- **Memory leaks & GC storms:** Track monotonic RSS drift and early-warning capacity forecasting.
