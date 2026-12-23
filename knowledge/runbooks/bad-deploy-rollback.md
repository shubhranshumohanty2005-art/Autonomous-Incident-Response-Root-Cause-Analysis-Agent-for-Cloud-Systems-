---
id: rb-bad-deploy-rollback
title: Bad Deployment Detection & Safe Rollback
kind: runbook
services:
  - gateway
  - catalog
  - checkout
  - payment
tags:
  - deploy
  - rollback
  - regression
  - release
  - version
reference: false
source: opspilot-curated-runbook
---

# Bad Deployment Detection & Safe Rollback

## Symptoms

- Sudden step-change in error rate, p95 latency, or memory/CPU occurring within 15 minutes after a deployment event.
- Service version metadata reports a new `commitSha` different from `previousSha`.
- New Drain3 log templates appear exclusively on the new release version.
- Incident onset begins at the deployed service and propagates to upstream callers along the dependency graph.

## Immediate Triage

1. Verify deployment metadata: service name, `commitSha`, `previousSha`, `author`, `diffSummary`, and exact `deployedAt` timestamp.
2. Confirm temporal precedence: anomaly onset must follow `deployedAt` (not precede it).
3. Check whether diff summary touches hot paths, timeouts, retry policies, database queries, or memory caches.
4. Perform a dry-run preview of the rollback action to confirm `targetSha` is valid and blast radius is understood.

## Remediation Actions (Allow-Listed)

- **Rollback (`rollback`)**: Roll back the offending service directly to `previousSha`. Always requires human approval with clear rollback plan and post-action verification.
- **Feature Flag (`feature_flag`)**: Prefer toggling off a gated feature flag when the regression is cleanly isolated behind one.

## Verification & Exit Criteria

- Running service metadata matches `previousSha`.
- Error rate and p95 latency revert to pre-deployment baseline within 2 minutes.
- Follow-up action created to add a regression test and canary gate before re-deploying.
