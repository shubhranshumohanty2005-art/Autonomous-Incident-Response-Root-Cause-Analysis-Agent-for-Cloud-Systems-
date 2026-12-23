# MongoDB Collections, Indexes & TTL Policy

> Raw telemetry (logs, metrics, traces) is **NOT** stored in MongoDB. It stays in Loki, Prometheus, and Tempo and is queried read-only by `apps/ai`.

| Collection | Key Indexes | Unique | TTL Index |
| :--- | :--- | :--- | :--- |
| `users` | `{ role: 1 }` | `{ firebaseUid: 1 }`, `{ email: 1 }` | None |
| `services` | `{ tier: 1, healthStatus: 1 }` | `{ name: 1 }` | None |
| `deployments` | `{ service: 1, deployedAt: -1 }`, `{ commitSha: 1 }` | `{ service: 1, commitSha: 1 }` | `deployedAt` (90 days) |
| `alerts` | `{ fingerprint: 1, startsAt: -1 }`, `{ service: 1, startsAt: -1 }`, `{ incidentId: 1 }` | — | `startsAt` (30 days) |
| `incidents` | `{ status: 1, severity: 1, startedAt: -1 }`, `{ services: 1, startedAt: -1 }` | — | None |
| `evidences` | `{ incidentId: 1, type: 1, createdAt: 1 }` | — | `createdAt` (90 days) |
| `hypotheses` | `{ incidentId: 1, rank: 1 }` | — | None |
| `agentsteps` | `{ incidentId: 1, stepIndex: 1 }`, `{ agent: 1, startedAt: -1 }` | — | `startedAt` (60 days) |
| `actions` | `{ status: 1, expiresAt: 1 }`, `{ incidentId: 1, createdAt: -1 }` | — | None |
| `postmortems` | `{ status: 1, updatedAt: -1 }` | `{ incidentId: 1 }` | None |
| `knowledgedocs` | `{ kind: 1, services: 1 }` | `{ sourcePath: 1 }` | None |
| `chatmessages` | `{ sessionId: 1, createdAt: 1 }`, `{ incidentId: 1, createdAt: 1 }` | — | `createdAt` (90 days) |
| `apikeys` | `{ prefix: 1 }`, `{ revokedAt: 1 }` | `{ keyHash: 1 }` | None |
| `auditlogs` | `{ actorId: 1, createdAt: -1 }`, `{ resourceType: 1, resourceId: 1 }`, `{ eventType: 1, createdAt: -1 }` | — | None (**append-only**, updates/deletes rejected) |
| `evalruns` | `{ status: 1, startedAt: -1 }` | — | None |

## Append-Only Audit Log Enforcement
Wave 1 (Agent B) Mongoose schema middleware MUST block `updateOne`, `updateMany`, `findOneAndUpdate`, `deleteOne`, `deleteMany`, and `findOneAndDelete` on `auditlogs`.
