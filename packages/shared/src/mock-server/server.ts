import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import { Server as SocketServer } from 'socket.io';
import type { ClientToServerEvents, ServerToClientEvents } from '../contracts/sockets.js';
import { SOCKET_EVENTS } from '../contracts/sockets.js';
import {
  MOCK_ACTIONS,
  MOCK_AGENT_STEPS,
  MOCK_API_KEYS,
  MOCK_AUDIT_LOGS,
  MOCK_EVAL_RUNS,
  MOCK_EVIDENCE,
  MOCK_HYPOTHESES,
  MOCK_INCIDENTS,
  MOCK_KNOWLEDGE_DOCS,
  MOCK_POSTMORTEMS,
  MOCK_SERVICES,
  MOCK_USER,
} from '../contracts/fixtures.js';

/**
 * Contract mock server for Wave 1 parallel development (Agent A Web & smoke checks).
 * Serves strictly labelled mock data matching @opspilot/shared Zod contracts.
 */
const PORT = Number(process.env['MOCK_PORT'] ?? '4010');
const ALLOWED_ORIGIN = process.env['MOCK_CORS_ORIGIN'] ?? 'http://localhost:5173';

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Headers': 'Content-Type, X-CSRF-Token, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
    'X-OpsPilot-Mock': 'true',
  });
  res.end(JSON.stringify(body));
}

function paginate<T>(items: T[], url: URL) {
  const page = Math.max(1, Number(url.searchParams.get('page') ?? '1'));
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') ?? '20')));
  const start = (page - 1) * limit;
  const slice = items.slice(start, start + limit);
  return {
    items: slice,
    page,
    limit,
    total: items.length,
    totalPages: Math.ceil(items.length / limit),
  };
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const text = Buffer.concat(chunks).toString('utf-8').trim();
  if (!text) return {};
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return {};
  }
}

let killSwitchEnabled = false;
const now = () => new Date().toISOString();

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${PORT}`);
  const path = url.pathname;
  const method = req.method ?? 'GET';

  if (method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Headers': 'Content-Type, X-CSRF-Token, Authorization',
      'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
    });
    res.end();
    return;
  }

  // Health probes
  if (path === '/health/live' || path === '/health/ready') {
    sendJson(res, 200, {
      status: 'ok',
      service: 'opspilot-mock-server',
      version: '0.1.0',
      timestamp: now(),
      checks: { contracts: 'up', sockets: 'up' },
    });
    return;
  }

  // Auth routes (mock flow only)
  if (method === 'POST' && path === '/api/v1/auth/session') {
    sendJson(res, 200, {
      status: 'otp_required',
      challengeId: `mock-chal-${randomUUID().slice(0, 8)}`,
      emailMasked: 'o***@opspilot.local',
      resendAfterSeconds: 60,
    });
    return;
  }
  if (method === 'POST' && path === '/api/v1/auth/otp/verify') {
    const body = await readBody(req);
    if (body['code'] !== '123456') {
      sendJson(res, 401, {
        error: {
          code: 'INVALID_OTP',
          message: 'Invalid verification code (mock accepts 123456).',
          requestId: randomUUID(),
        },
      });
      return;
    }
    sendJson(res, 200, {
      status: 'authenticated',
      user: MOCK_USER,
      csrfToken: 'mock-csrf-token-0123456789abcdef',
      trustedDeviceExpiresAt: null,
    });
    return;
  }
  if (method === 'POST' && path === '/api/v1/auth/otp/resend') {
    sendJson(res, 200, { sent: true, resendAfterSeconds: 60 });
    return;
  }
  if (method === 'GET' && path === '/api/v1/auth/me') {
    sendJson(res, 200, {
      user: MOCK_USER,
      csrfToken: 'mock-csrf-token-0123456789abcdef',
      trustedDevice: false,
    });
    return;
  }
  if (method === 'POST' && path === '/api/v1/auth/logout') {
    sendJson(res, 200, { ok: true });
    return;
  }

  // Overview
  if (method === 'GET' && path === '/api/v1/overview') {
    sendJson(res, 200, {
      healthyServices: MOCK_SERVICES.filter((s) => s.healthStatus === 'healthy').length,
      totalServices: MOCK_SERVICES.length,
      openIncidents: MOCK_INCIDENTS.length,
      awaitingApprovals: MOCK_ACTIONS.filter((a) => a.status === 'pending').length,
      medianTimeToDiagnosisMs: null,
      alertNoiseReduction: null,
      killSwitchActive: killSwitchEnabled,
      dataSource: 'mock',
      recentIncidents: MOCK_INCIDENTS,
    });
    return;
  }

  // Services & Topology
  if (method === 'GET' && path === '/api/v1/services') {
    sendJson(res, 200, paginate(MOCK_SERVICES, url));
    return;
  }
  if (method === 'GET' && path === '/api/v1/topology') {
    sendJson(res, 200, {
      nodes: MOCK_SERVICES.map((s) => ({
        id: s.name,
        name: s.name,
        tier: s.tier,
        healthStatus: s.healthStatus,
        openIncidents: s.name === 'checkout' || s.name === 'gateway' ? 1 : 0,
        inBlastRadius: s.name === 'checkout' || s.name === 'gateway',
      })),
      edges: MOCK_SERVICES.flatMap((s) =>
        s.dependencies.map((dep) => ({
          id: `${s.name}->${dep}`,
          source: s.name,
          target: dep,
          inBlastRadius: s.name === 'gateway' && dep === 'checkout',
        })),
      ),
      activeIncidentId: MOCK_INCIDENTS[0]?.id ?? null,
    });
    return;
  }

  // Incidents
  if (method === 'GET' && path === '/api/v1/incidents') {
    sendJson(res, 200, paginate(MOCK_INCIDENTS, url));
    return;
  }
  if (method === 'GET' && /^\/api\/v1\/incidents\/[^/]+$/.test(path)) {
    sendJson(res, 200, {
      incident: MOCK_INCIDENTS[0],
      evidence: MOCK_EVIDENCE,
      hypotheses: MOCK_HYPOTHESES,
      agentSteps: MOCK_AGENT_STEPS,
      actions: MOCK_ACTIONS,
      postmortemId: MOCK_POSTMORTEMS[0]?.id ?? null,
    });
    return;
  }
  if (method === 'GET' && /^\/api\/v1\/incidents\/[^/]+\/timeline$/.test(path)) {
    sendJson(res, 200, {
      items: MOCK_AGENT_STEPS.map((s) => ({
        id: s.id,
        timestamp: s.startedAt,
        kind: 'agent_step',
        title: `${s.agent} (${s.status})`,
        detail: s.outputSummary,
      })),
    });
    return;
  }
  if (method === 'POST' && /^\/api\/v1\/incidents\/[^/]+\/(reinvestigate|resolve)$/.test(path)) {
    sendJson(res, 202, { ok: true, mock: true, incident: MOCK_INCIDENTS[0] });
    return;
  }

  // Actions
  if (method === 'GET' && path === '/api/v1/actions') {
    sendJson(res, 200, paginate(MOCK_ACTIONS, url));
    return;
  }
  if (method === 'POST' && path === '/api/v1/actions/kill-switch') {
    const body = await readBody(req);
    killSwitchEnabled = Boolean(body['enabled']);
    sendJson(res, 200, {
      enabled: killSwitchEnabled,
      updatedBy: MOCK_USER.email,
      updatedAt: now(),
      reason: String(body['reason'] ?? 'Mock toggle'),
    });
    return;
  }
  if (method === 'POST' && path === '/api/v1/actions/dry-run') {
    sendJson(res, 200, {
      actionId: MOCK_ACTIONS[0]?.id,
      dryRunResult: MOCK_ACTIONS[0]?.dryRunResult,
      risk: 'medium',
      rollbackPlan: MOCK_ACTIONS[0]?.rollbackPlan,
      requiredRole: 'operator',
    });
    return;
  }
  if (method === 'POST' && /^\/api\/v1\/actions\/[^/]+\/(approve|reject)$/.test(path)) {
    const updated = {
      ...MOCK_ACTIONS[0]!,
      status: path.endsWith('/approve') ? ('approved' as const) : ('rejected' as const),
      approvedBy: path.endsWith('/approve') ? MOCK_USER.email : null,
      updatedAt: now(),
    };
    io.emit(SOCKET_EVENTS.ACTION_UPDATED, {
      action: updated,
      previousStatus: 'pending',
      timestamp: now(),
    });
    sendJson(res, 200, { action: updated });
    return;
  }

  // Chat (emits mock streaming tokens)
  if (method === 'POST' && path === '/api/v1/chat') {
    const body = await readBody(req);
    const sessionId = String(body['sessionId'] ?? `chat-${randomUUID().slice(0, 8)}`);
    const messageId = `msg-${randomUUID().slice(0, 8)}`;
    const reply = 'MOCK RESPONSE: checkout latency correlates with deploy 9f8e7d6c5b4a.';
    io.emit(SOCKET_EVENTS.CHAT_TOKEN, {
      sessionId,
      messageId,
      delta: reply,
      done: true,
      evidenceIds: ['ev-mock-dep-01', 'ev-mock-log-01'],
      timestamp: now(),
    });
    sendJson(res, 200, { sessionId, messageId, status: 'streaming' });
    return;
  }

  // Postmortems
  if (method === 'GET' && path === '/api/v1/postmortems') {
    sendJson(res, 200, paginate(MOCK_POSTMORTEMS, url));
    return;
  }
  if (method === 'GET' && /^\/api\/v1\/postmortems\/[^/]+\/export$/.test(path)) {
    res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8' });
    res.end(`# ${MOCK_POSTMORTEMS[0]?.title}\n\n${MOCK_POSTMORTEMS[0]?.summary}\n`);
    return;
  }
  if ((method === 'GET' || method === 'PATCH') && /^\/api\/v1\/postmortems\/[^/]+$/.test(path)) {
    sendJson(res, 200, MOCK_POSTMORTEMS[0]);
    return;
  }

  // Knowledge
  if (method === 'GET' && path === '/api/v1/knowledge') {
    sendJson(res, 200, paginate(MOCK_KNOWLEDGE_DOCS, url));
    return;
  }
  if (method === 'POST' && path === '/api/v1/knowledge/search') {
    const body = await readBody(req);
    sendJson(res, 200, {
      query: String(body['query'] ?? ''),
      citations: [
        {
          chunkId: 'chunk-mock-checkout-01',
          docId: 'kb-mock-01',
          title: 'Checkout Timeout Triage Runbook (Mock)',
          heading: 'Rollback Procedure',
          sourcePath: 'knowledge/runbooks/checkout-timeouts.md',
          excerpt: 'MOCK: Roll back checkout when 5xx spikes immediately after deploy.',
          score: 0.91,
        },
      ],
      noRelevantMatch: false,
    });
    return;
  }

  // Eval, Users, API Keys, Audit, Ingest
  if (method === 'GET' && path === '/api/v1/eval/runs') {
    sendJson(res, 200, paginate(MOCK_EVAL_RUNS, url));
    return;
  }
  if (method === 'GET' && path === '/api/v1/users') {
    sendJson(res, 200, paginate([MOCK_USER], url));
    return;
  }
  if (method === 'GET' && path === '/api/v1/api-keys') {
    sendJson(res, 200, paginate(MOCK_API_KEYS, url));
    return;
  }
  if (method === 'GET' && path === '/api/v1/audit') {
    sendJson(res, 200, paginate(MOCK_AUDIT_LOGS, url));
    return;
  }
  if (method === 'POST' && path.startsWith('/api/v1/ingest/')) {
    sendJson(res, 202, {
      accepted: 1,
      deduplicated: 0,
      jobIds: [`mock-job-${randomUUID().slice(0, 8)}`],
    });
    return;
  }

  sendJson(res, 404, {
    error: {
      code: 'NOT_FOUND',
      message: `No mock handler for ${method} ${path}`,
      requestId: randomUUID(),
    },
  });
});

const io = new SocketServer<ClientToServerEvents, ServerToClientEvents>(server, {
  cors: {
    origin: ALLOWED_ORIGIN,
    credentials: true,
  },
});

io.on('connection', (socket) => {
  socket.on(SOCKET_EVENTS.CLIENT_SUBSCRIBE_INCIDENT, (incidentId) => {
    void socket.join(`incident:${incidentId}`);
  });
  socket.on(SOCKET_EVENTS.CLIENT_UNSUBSCRIBE_INCIDENT, (incidentId) => {
    void socket.leave(`incident:${incidentId}`);
  });
});

server.listen(PORT, () => {
  console.info(`OpsPilot contract mock server listening on http://localhost:${PORT}`);
});
