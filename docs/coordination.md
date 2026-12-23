# OpsPilot Cross-Agent Coordination Log

> **Rule:** Only the **Lead / Integrator** modifies `packages/shared/`, `docs/api/`, `docker-compose.yml`, `.github/workflows/`, and root configuration files.
> Agents needing a contract change append a structured request below and notify the Lead on the swarm board.

## Request Template

```markdown
### [REQ-XXX] <Short Title>
- **From:** Agent <A|B|C|D>
- **Date:** YYYY-MM-DD
- **Status:** merged | approved | rejected | merged
- **Target contract:** <file path / endpoint / socket event / schema>
- **Change needed:** <exact fields/types/semantics>
- **Reason / blocker:** <why current contract is insufficient>
- **Impact:** <other agents affected>
```

## Active Requests

### [REQ-001] Update CI Python dependency install to `apps/ai/requirements.txt`
- **From:** Agent C
- **Date:** 2026-12-23
- **Status:** merged
- **Target contract:** `.github/workflows/ci.yml` (`python-checks` job)
- **Change needed:** Install `apps/ai/requirements.txt` (which includes CPU-only PyTorch via `--extra-index-url https://download.pytorch.org/whl/cpu`) instead of `apps/ai/requirements-wave0.txt` so Wave 1 ML/RAG tests run in CI.
- **Reason / blocker:** Agent C does not own `.github/workflows/ci.yml`; new Wave 1 modules/tests require `numpy`, `pandas`, `scikit-learn`, `drain3`, `qdrant-client`, `rank-bm25`, `mlflow-skinny`, `prophet`, `sentence-transformers`, and CPU-only `torch`.
- **Impact:** CI `python-checks` job only. No schema or API contract changes.

### [REQ-002] Add `--org-id` argument to `scripts/ingest_knowledge.py`
- **From:** Agent C
- **Date:** 2026-12-23
- **Status:** merged
- **Target contract:** `scripts/ingest_knowledge.py`
- **Change needed:** Add `--org-id` CLI flag (default `org-default`) and pass `org_id=args.org_id` to `store.upsert_chunks(...)` and `store.search(...)`.
- **Reason / blocker:** Wave 2 hardened `KnowledgeStore.upsert_chunks` and `KnowledgeStore.search` to require mandatory `org_id` for strict multi-tenant Qdrant isolation. `scripts/ingest_knowledge.py` is outside Agent C's owned folders.
- **Impact:** CLI script only; zero API/schema contract changes.

### [REQ-003] Register `apps/executor` in `pnpm-workspace.yaml`
- **From:** Agent B
- **Date:** 2026-12-23
- **Status:** merged
- **Target contract:** `pnpm-workspace.yaml` + `pnpm-lock.yaml`
- **Change needed:** Add `"apps/executor"` to `packages:` in `pnpm-workspace.yaml` and run `pnpm install` cleanly to link `@opspilot/executor` workspace dependencies (`@opspilot/shared`, `express`, `helmet`, `pino`, `pino-http`, `zod`, `supertest`, `tsx`, `typescript`, `vitest` — all versions already pinned in `apps/api/package.json`).
- **Reason / blocker:** Agent B does not own root configs (`pnpm-workspace.yaml` / `pnpm-lock.yaml`). `apps/executor` is implemented and tested locally with exact matching versions.
- **Impact:** Enables `pnpm --filter @opspilot/executor build/typecheck/test` in root scripts and CI. No API schema changes.
