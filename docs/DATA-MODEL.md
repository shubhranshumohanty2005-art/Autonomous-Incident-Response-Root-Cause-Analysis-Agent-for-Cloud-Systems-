# OpsPilot Data Model & Multi-Tenant Retention Policy (`docs/DATA-MODEL.md`)

> Raw high-volume telemetry (logs, metric series, trace spans) is **NOT** stored in MongoDB. It resides in Loki, Prometheus, and Tempo and is queried read-only by `apps/ai`.

## 1. Multi-Tenant Isolation (`orgId`)
- **Mandatory Scoping:** Every tenant-owned MongoDB collection stores an indexed `orgId` string. Every query, update, Redis key (`org:{orgId}:...`), BullMQ job payload, Socket.IO room (`org:{orgId}`), Qdrant vector search filter, and Drain3 template store `(org_id, service)` derives `orgId` strictly from the verified session or hashed API key — **never** from client request bodies or query strings.
- **Cross-Org Behavior:** Attempting to read or mutate a resource belonging to another `orgId` returns `404 Not Found` (preventing ID enumeration across tenants).
- **Pre-Storage Redaction:** Secrets, tokens, passwords, cookies, emails, phone numbers, card numbers, and org-custom regex patterns are redacted **before** persistence in MongoDB, embedding in Qdrant, or egress to any LLM provider.

## 2. MongoDB Collections, Indexes & Retention

| Collection | Org-Scoped | Key Indexes | Unique Constraints | TTL / Retention |
| :--- | :--- | :--- | :--- | :--- |
| `organizations` | Primary (`_id`/`slug`) | `{ slug: 1 }` | `{ slug: 1 }` | None (persistent config: `allowCloudLlm`, `killSwitchEnabled`, `customRedactionPatterns`) |
| `memberships` | Yes (`orgId`) | `{ orgId: 1, role: 1 }`, `{ userId: 1 }` | `{ orgId: 1, userId: 1 }` | None |
| `invitations` | Yes (`orgId`) | `{ orgId: 1, email: 1 }`, `{ tokenHash: 1 }` | `{ tokenHash: 1 }` | `expiresAt` (**48 hours**, single-use) |
| `users` | Global identity (linked via `memberships`) | `{ role: 1 }` | `{ firebaseUid: 1 }`, `{ email: 1 }` | None (TOTP secret encrypted AES-256-GCM; recovery codes hashed single-use) |
| `services` | Yes (`orgId`) | `{ orgId: 1, tier: 1, healthStatus: 1 }` | `{ orgId: 1, name: 1 }` | None |
| `deployments` | Yes (`orgId`) | `{ orgId: 1, service: 1, deployedAt: -1 }`, `{ orgId: 1, commitSha: 1 }` | `{ orgId: 1, service: 1, commitSha: 1 }` | `deployedAt` (**90 days**) |
| `alerts` | Yes (`orgId`) | `{ orgId: 1, fingerprint: 1, startsAt: -1 }`, `{ orgId: 1, service: 1, startsAt: -1 }`, `{ incidentId: 1 }` | — | `startsAt` (**30 days**) |
| `incidents` | Yes (`orgId`) | `{ orgId: 1, status: 1, severity: 1, startedAt: -1 }`, `{ orgId: 1, services: 1, startedAt: -1 }` | — | None (operational record; archive via policy) |
| `evidences` | Yes (`orgId`) | `{ orgId: 1, incidentId: 1, type: 1, createdAt: 1 }` | — | `createdAt` (**90 days**) |
| `hypotheses` | Yes (`orgId`) | `{ orgId: 1, incidentId: 1, rank: 1 }` | — | None |
| `agentsteps` | Yes (`orgId`) | `{ orgId: 1, incidentId: 1, stepIndex: 1 }`, `{ orgId: 1, agent: 1, startedAt: -1 }` | — | `startedAt` (**60 days**) |
| `actions` | Yes (`orgId`) | `{ orgId: 1, status: 1, expiresAt: 1 }`, `{ orgId: 1, incidentId: 1, createdAt: -1 }`, `{ idempotencyKey: 1 }` | `{ orgId: 1, idempotencyKey: 1 }` | None (pending approval expires in **5 min**, max 15m) |
| `postmortems` | Yes (`orgId`) | `{ orgId: 1, status: 1, updatedAt: -1 }` | `{ orgId: 1, incidentId: 1 }` | None |
| `knowledgedocs` | Yes (`orgId`) | `{ orgId: 1, kind: 1, services: 1 }` | `{ orgId: 1, sourcePath: 1 }` | None (deletion removes Qdrant vectors) |
| `chatmessages` | Yes (`orgId`) | `{ orgId: 1, sessionId: 1, createdAt: 1 }`, `{ orgId: 1, incidentId: 1, createdAt: 1 }` | — | `createdAt` (**90 days**) |
| `apikeys` | Yes (`orgId`) | `{ orgId: 1, prefix: 1 }`, `{ revokedAt: 1 }` | `{ keyHash: 1 }` | None (only SHA-256 + pepper digest stored) |
| `auditlogs` | Yes (`orgId`) | `{ orgId: 1, createdAt: 1 }`, `{ orgId: 1, actorId: 1, createdAt: -1 }`, `{ orgId: 1, resourceType: 1, resourceId: 1 }`, `{ orgId: 1, eventType: 1, createdAt: -1 }` | `{ orgId: 1, entryHash: 1 }` | None (**append-only**, hash-chained) |
| `evalruns` | Yes (`orgId`) | `{ orgId: 1, status: 1, startedAt: -1 }` | — | None |

> Note: Collection names match `docs/architecture/mongodb-indexes.md` (Wave 1 baseline) extended with Wave 2 multi-tenant `organizations`, `memberships`, `invitations`, and `orgId` scoping.

## 3. Append-Only SHA-256 Hash-Chained Audit Log
- Each `auditlogs` document stores `prevHash` (previous entry's `entryHash` within the same `orgId`, or genesis sentinel) and `entryHash = computeAuditEntryHash(...)` from `@opspilot/shared`.
- Mongoose middleware blocks `updateOne`, `updateMany`, `findOneAndUpdate`, `deleteOne`, `deleteMany`, and `findOneAndDelete`.
- Admins verify chain integrity on demand via `GET /api/v1/audit/verify`, detecting modified, deleted, or reordered entries.

## 4. Redis Keyspace & TTLs
- Email OTP digest: HMAC-SHA256 only, **5m TTL**, single-use, 5 attempts -> **15m lockout**, 60s resend cooldown, 5 sends/hr cap.
- Session & refresh-token family: short-lived session token + rotating hashed refresh token (reuse revokes entire token family).
- Webhook idempotency keys: scoped by `orgId`, bounded TTL.
- LLM response cache & rate-limit buckets: keyed by `orgId` + prompt hash.
- Per-service executor lock: prevents concurrent remediation races.

## 5. Qdrant Vector Store (`apps/ai`)
- Payload includes mandatory `org_id`, `doc_id`, `chunk_id`, `source_path`, `kind`, and `services`.
- `KnowledgeStore.search(org_id=...)` rejects calls missing `org_id` to guarantee cross-tenant retrieval is impossible.
- `delete_document(org_id, doc_id)` purges all vectors for that tenant document.
- All chunk text is redacted prior to embedding.

## 6. Observability Backend Retention (Local Demo Compose)
- **Prometheus:** `7d` TSDB retention (`--storage.tsdb.retention.time=7d`).
- **Loki / Tempo:** Local filesystem volumes bounded by laptop disk policy; production deployments should configure S3/GCS lifecycle rules (typically 30d logs / 14–30d traces).
