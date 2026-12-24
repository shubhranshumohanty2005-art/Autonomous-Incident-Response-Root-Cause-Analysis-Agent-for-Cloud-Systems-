/**
 * OpsPilot MongoDB Seed Script (Wave 1 — Agent D).
 *
 * Strictly populates clearly labelled `[SEED]` baseline records for local demo
 * workflows using idempotent upserts. NEVER presents seed records as live telemetry.
 *
 * Usage:
 *   npx tsx scripts/seed.ts --dry-run
 *   MONGO_URI=mongodb://127.0.0.1:27017/opspilot npx tsx scripts/seed.ts
 */
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';

interface SeedService {
  seedKey: string;
  name: string;
  owner: string;
  tier: 'tier-0' | 'tier-1' | 'tier-2' | 'tier-3';
  dependencies: string[];
  repo: string;
  healthStatus: 'healthy' | 'degraded' | 'down' | 'unknown';
  description: string;
  createdAt: string;
  updatedAt: string;
}

interface SeedDeployment {
  service: string;
  commitSha: string;
  previousSha: string | null;
  author: string;
  diffSummary: string;
  status: 'pending' | 'succeeded' | 'failed' | 'rolled_back';
  deployedAt: string;
  version: string;
}

interface SeedIncident {
  seedKey: string;
  title: string;
  severity: 'info' | 'low' | 'medium' | 'high' | 'critical';
  status: 'open' | 'investigating' | 'awaiting_approval' | 'mitigated' | 'resolved';
  services: string[];
  startedAt: string;
  detectedAt: string;
  resolvedAt: string | null;
  rootCause: string | null;
  confidence: number | null;
  alertCount: number;
  summary: string;
  inconclusive: boolean;
  createdAt: string;
  updatedAt: string;
}

interface SeedKnowledgeDoc {
  title: string;
  kind: 'runbook' | 'postmortem' | 'architecture' | 'play_notes';
  sourcePath: string;
  services: string[];
  tags: string[];
  chunkCount: number;
  checksum: string;
  indexedAt: string;
}

const BASE_TIME = '2026-12-20T09:00:00.000Z';

function sha256Short(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex').slice(0, 32);
}

export const SEED_SERVICES: SeedService[] = [
  {
    seedKey: 'seed-svc-gateway',
    name: 'gateway',
    owner: 'platform-edge',
    tier: 'tier-0',
    dependencies: ['catalog', 'checkout'],
    repo: 'opspilot/demo-gateway',
    healthStatus: 'unknown',
    description: '[SEED] Public storefront ingress gateway routing /browse and /checkout.',
    createdAt: BASE_TIME,
    updatedAt: BASE_TIME,
  },
  {
    seedKey: 'seed-svc-catalog',
    name: 'catalog',
    owner: 'merchandising',
    tier: 'tier-1',
    dependencies: [],
    repo: 'opspilot/demo-catalog',
    healthStatus: 'unknown',
    description: '[SEED] Product catalog lookup microservice with simulated database queries.',
    createdAt: BASE_TIME,
    updatedAt: BASE_TIME,
  },
  {
    seedKey: 'seed-svc-checkout',
    name: 'checkout',
    owner: 'orders-core',
    tier: 'tier-0',
    dependencies: ['payment'],
    repo: 'opspilot/demo-checkout',
    healthStatus: 'unknown',
    description: '[SEED] Order orchestration service calling payment authorization.',
    createdAt: BASE_TIME,
    updatedAt: BASE_TIME,
  },
  {
    seedKey: 'seed-svc-payment',
    name: 'payment',
    owner: 'payments',
    tier: 'tier-0',
    dependencies: [],
    repo: 'opspilot/demo-payment',
    healthStatus: 'unknown',
    description: '[SEED] Simulated payment authorization service (75-120ms baseline latency).',
    createdAt: BASE_TIME,
    updatedAt: BASE_TIME,
  },
];

export const SEED_DEPLOYMENTS: SeedDeployment[] = [
  {
    service: 'gateway',
    commitSha: '4c5d6e7f8a9b',
    previousSha: '3b4c5d6e7f8a',
    author: 'platform-ci[bot]',
    diffSummary: '[SEED] Baseline gateway v2.1.0 routing config with 4s upstream timeout.',
    status: 'succeeded',
    deployedAt: '2026-12-20T09:10:00.000Z',
    version: 'v2.1.0',
  },
  {
    service: 'catalog',
    commitSha: '2b3c4d5e6f7a',
    previousSha: '1a2b3c4d5e60',
    author: 'merch-ci[bot]',
    diffSummary: '[SEED] Baseline catalog v1.8.0 with catalog_cache feature flag disabled.',
    status: 'succeeded',
    deployedAt: '2026-12-20T09:15:00.000Z',
    version: 'v1.8.0',
  },
  {
    service: 'checkout',
    commitSha: '1a2b3c4d5e6f',
    previousSha: '0f1e2d3c4b5a',
    author: 'orders-ci[bot]',
    diffSummary: '[SEED] Stable checkout v1.4.1 with 1500ms payment authorization timeout.',
    status: 'succeeded',
    deployedAt: '2026-12-20T09:20:00.000Z',
    version: 'v1.4.1',
  },
  {
    service: 'payment',
    commitSha: '7d6e5f4a3b2c',
    previousSha: '6c5d4e3f2a1b',
    author: 'payments-ci[bot]',
    diffSummary: '[SEED] Baseline payment v3.0.4 authorization service.',
    status: 'succeeded',
    deployedAt: '2026-12-20T09:25:00.000Z',
    version: 'v3.0.4',
  },
  {
    service: 'checkout',
    commitSha: '9f8e7d6c5b4a',
    previousSha: '1a2b3c4d5e6f',
    author: 'orders-ci[bot]',
    diffSummary:
      '[SEED] Historical bad deploy example: lowered payment HTTP timeout from 1500ms to 50ms.',
    status: 'rolled_back',
    deployedAt: '2026-12-21T14:00:00.000Z',
    version: 'v1.4.2-bad',
  },
];

export const SEED_INCIDENTS: SeedIncident[] = [
  {
    seedKey: 'seed-inc-checkout-timeout-history',
    title: '[SEED] Historical: Checkout 504 timeout spike after deploy 9f8e7d6c5b4a',
    severity: 'critical',
    status: 'resolved',
    services: ['checkout', 'gateway'],
    startedAt: '2026-12-21T14:02:00.000Z',
    detectedAt: '2026-12-21T14:02:45.000Z',
    resolvedAt: '2026-12-21T14:11:00.000Z',
    rootCause:
      '[SEED] Payment HTTP client timeout was lowered to 50ms while payment p50 latency is ~95ms. Resolved by rolling back checkout to 1a2b3c4d5e6f.',
    confidence: 0.91,
    alertCount: 6,
    summary: '[SEED] Historical incident record for baseline RAG/timeline display — not live.',
    inconclusive: false,
    createdAt: '2026-12-21T14:02:45.000Z',
    updatedAt: '2026-12-21T14:11:00.000Z',
  },
  {
    seedKey: 'seed-inc-catalog-db-latency-history',
    title: '[SEED] Historical: Catalog p95 latency regression during DB contention',
    severity: 'high',
    status: 'resolved',
    services: ['catalog', 'gateway'],
    startedAt: '2026-12-22T10:15:00.000Z',
    detectedAt: '2026-12-22T10:16:00.000Z',
    resolvedAt: '2026-12-22T10:28:00.000Z',
    rootCause:
      '[SEED] Catalog SELECT queries spiked above 1.1s p95. Mitigated by enabling catalog_cache feature flag.',
    confidence: 0.84,
    alertCount: 4,
    summary: '[SEED] Historical incident record for demo context — not live telemetry.',
    inconclusive: false,
    createdAt: '2026-12-22T10:16:00.000Z',
    updatedAt: '2026-12-22T10:28:00.000Z',
  },
];

export const SEED_KNOWLEDGE_DOCS: SeedKnowledgeDoc[] = [
  {
    title: '[SEED] Runbook: Checkout Payment Timeout & Rollback',
    kind: 'runbook',
    sourcePath: 'knowledge/runbooks/checkout-payment-timeout.seed.md',
    services: ['checkout', 'payment', 'gateway'],
    tags: ['timeout', 'rollback', 'bad_deploy', '504'],
    chunkCount: 0,
    checksum: sha256Short('seed-runbook-checkout-payment-timeout'),
    indexedAt: BASE_TIME,
  },
  {
    title: '[SEED] Runbook: Catalog DB Slowdown & Cache Mitigation',
    kind: 'runbook',
    sourcePath: 'knowledge/runbooks/catalog-db-slowdown.seed.md',
    services: ['catalog', 'gateway'],
    tags: ['latency', 'database', 'feature_flag', 'catalog_cache'],
    chunkCount: 0,
    checksum: sha256Short('seed-runbook-catalog-db-slowdown'),
    indexedAt: BASE_TIME,
  },
];

function serializeValue(val: unknown): string {
  if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(val)) {
    return `new Date(${JSON.stringify(val)})`;
  }
  if (Array.isArray(val)) {
    return `[${val.map((item) => serializeValue(item)).join(', ')}]`;
  }
  if (val && typeof val === 'object') {
    const entries = Object.entries(val as Record<string, unknown>).map(
      ([k, v]) => `${JSON.stringify(k)}: ${serializeValue(v)}`,
    );
    return `{ ${entries.join(', ')} }`;
  }
  return JSON.stringify(val);
}

export function buildMongoshSeedScript(): string {
  const lines: string[] = [
    '// Generated by scripts/seed.ts — idempotent [SEED] upserts with BSON Date fields.',
    'const summary = { services: 0, deployments: 0, incidents: 0, knowledgedocs: 0 };',
  ];

  for (const svc of SEED_SERVICES) {
    lines.push(
      `db.services.updateOne({ name: ${JSON.stringify(svc.name)} }, { $set: ${serializeValue(svc)} }, { upsert: true }); summary.services += 1;`,
    );
  }
  for (const dep of SEED_DEPLOYMENTS) {
    lines.push(
      `db.deployments.updateOne({ service: ${JSON.stringify(dep.service)}, commitSha: ${JSON.stringify(dep.commitSha)} }, { $set: ${serializeValue(dep)} }, { upsert: true }); summary.deployments += 1;`,
    );
  }
  for (const inc of SEED_INCIDENTS) {
    lines.push(
      `db.incidents.updateOne({ seedKey: ${JSON.stringify(inc.seedKey)} }, { $set: ${serializeValue(inc)} }, { upsert: true }); summary.incidents += 1;`,
    );
  }
  for (const doc of SEED_KNOWLEDGE_DOCS) {
    lines.push(
      `db.knowledgedocs.updateOne({ sourcePath: ${JSON.stringify(doc.sourcePath)} }, { $set: ${serializeValue(doc)} }, { upsert: true }); summary.knowledgedocs += 1;`,
    );
  }

  lines.push('print(JSON.stringify({ seeded: true, label: "[SEED]", summary }));');
  return lines.join('\n');
}

function runSeed(): void {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const mongoUri = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/opspilot';
  const script = buildMongoshSeedScript();

  if (dryRun) {
    console.info('[SEED] Dry-run mode — no database writes performed.');
    console.info(
      JSON.stringify(
        {
          label: '[SEED]',
          mongoUri: mongoUri.replace(/\/\/[^@]+@/, '//[REDACTED]@'),
          counts: {
            services: SEED_SERVICES.length,
            deployments: SEED_DEPLOYMENTS.length,
            incidents: SEED_INCIDENTS.length,
            knowledgedocs: SEED_KNOWLEDGE_DOCS.length,
          },
          services: SEED_SERVICES.map((s) => ({
            name: s.name,
            tier: s.tier,
            dependencies: s.dependencies,
          })),
        },
        null,
        2,
      ),
    );
    return;
  }

  try {
    const out = execFileSync('mongosh', [mongoUri, '--quiet'], {
      input: script,
      encoding: 'utf8',
    });
    console.info(`[SEED] Applied via local mongosh: ${out.trim()}`);
    return;
  } catch {
    // Fallback to Docker Compose mongo container when local mongosh CLI is not installed.
  }

  const out = execFileSync(
    'docker',
    ['compose', 'exec', '-T', 'mongo', 'mongosh', mongoUri, '--quiet'],
    {
      input: script,
      encoding: 'utf8',
    },
  );
  console.info(`[SEED] Applied via docker compose mongo: ${out.trim()}`);
}

const isEntrypoint =
  typeof process.argv[1] === 'string' &&
  (process.argv[1].endsWith('seed.ts') || process.argv[1].endsWith('seed.js'));

if (isEntrypoint) {
  runSeed();
}
