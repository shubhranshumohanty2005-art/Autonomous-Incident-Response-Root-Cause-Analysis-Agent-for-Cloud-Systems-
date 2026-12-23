# OpsPilot Wave & Agent Status

> Every agent updates its own row whenever completing a milestone or hitting a blocker.

## Current Phase
- **Wave:** Wave 0 (Foundation & Contracts) — **DONE** (tagged `wave-0-contracts`). Waiting for user approval to launch Wave 1 parallel agents via Swarm.

## Agent Board

| Agent | Branch | Owned Scope | Done | Doing | Blocked |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Lead / Integrator** | `main` | `packages/shared/`, `docs/api/`, `docker-compose.yml`, CI, root configs | Repo & toolchain audit, git init, monorepo scaffold, 15 Zod v4 schemas + 23 JSON Schemas, matching Pydantic v2 models, OpenAPI 3.1 (35 paths), MongoDB index/TTL spec, Socket.IO contracts, contract mock server (`:4010`), Compose profiles, CI, `.env.example`, `Makefile`, `scripts/dev.ps1`, README | Awaiting Wave 0 approval | None |
| **Agent A (Web)** | `wave1/web` | `apps/web/` | React 19 + Vite + Tailwind v4 control room (`:5174`), dark/light tokens, Inter + JetBrains Mono, WCAG AA UI primitives + `Ctrl+K` command palette, Firebase Google Auth + 6-box Email OTP w/ paste/cooldown/lockout/trust-device, RBAC route guards, all 10 dashboard screens wired to `@opspilot/shared` + mock adapter (`VITE_USE_MOCKS=true`), 21/21 Vitest tests, 24 dark/light screenshots verified | — | None |
| **Agent B (API)** | `wave1/api` | `apps/api/` | — | Ready to start Wave 1 | User approval for Wave 1 |
| **Agent C (Data/ML & AI)** | `wave1/ai` | `apps/ai/`, `knowledge/`, ML/RAG scripts | — | Ready to start Wave 1 | User approval for Wave 1 |
| **Agent D (Platform/Eval)** | `wave1/platform` | `demo/`, `infra/`, `eval/`, `scripts/seed*` | — | Ready to start Wave 1 | User approval for Wave 1 |
