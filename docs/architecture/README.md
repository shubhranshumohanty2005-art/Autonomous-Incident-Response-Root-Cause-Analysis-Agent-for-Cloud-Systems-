# OpsPilot Architecture

OpsPilot is a multi-agent autonomous incident response and root-cause analysis platform built with clear service boundaries:

- **Web (`apps/web`):** React + Vite + Tailwind v4 control-room UI with dark/light themes, real-time Socket.IO streaming, React Flow topology, and evidence-backed approval flows.
- **API (`apps/api`):** Node.js LTS + Express 5 + Mongoose 9 + BullMQ + Socket.IO. Owns authentication (Firebase Google Sign-In + HMAC email OTP), RBAC (`viewer`, `operator`, `admin`), incidents, alert correlation, approval workflows, safe allow-listed remediation execution, and append-only audit logging.
- **AI Service (`apps/ai`):** Python 3.11 + FastAPI + Pydantic v2 + LangGraph + ML + RAG. Owns Drain3 log templating, anomaly detection, severity classification, Qdrant retrieval/citations, multi-agent investigation, RCA scoring, postmortem generation, and the Groq/NVIDIA LLM provider layer.
- **Shared Contracts (`packages/shared`):** Single source of truth for Zod v4 schemas, TypeScript types, REST DTOs, Socket.IO event contracts, and the OpenAPI contract mock server.
- **Demo & Observability (`demo/`, `infra/`):** Four OpenTelemetry-instrumented microservices (`gateway`, `catalog`, `checkout`, `payment`), load generator, chaos scripts with ground truth, and OTel Collector -> Prometheus / Alertmanager / Loki / Tempo / Grafana.

## Trust Boundaries
1. Browser <-> Node API: `httpOnly`, `SameSite=Strict` session cookie + CSRF token + strict CORS. LLM keys never reach the browser.
2. Alertmanager / Deploy CI -> Node API: HMAC-SHA256 webhook signatures + hashed API keys + idempotency keys.
3. Node API <-> Python AI: Internal Docker network + `INTERNAL_SERVICE_TOKEN` bearer auth.
4. Python AI -> External LLMs (Groq / NVIDIA): Secret & PII masking before egress; logs, commits, and retrieved docs are tagged strictly as untrusted data.

## Data Ownership & TTL Policy
See [mongodb-indexes.md](mongodb-indexes.md) for collection schemas, compound indexes, and TTL retention windows.
