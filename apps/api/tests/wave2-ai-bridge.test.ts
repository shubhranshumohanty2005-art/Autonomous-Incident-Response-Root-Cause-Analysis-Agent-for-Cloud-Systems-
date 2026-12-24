import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AiServiceBridge } from '../src/modules/ai/bridge.js';
import { AgentStepModel } from '../src/modules/agentsteps/model.js';
import { EvidenceModel } from '../src/modules/evidence/model.js';
import { HypothesisModel } from '../src/modules/hypotheses/model.js';
import { IncidentModel } from '../src/modules/incidents/model.js';
import { PostmortemModel } from '../src/modules/postmortems/model.js';
import { createTestContext, type TestContext } from './helpers/testContext.js';

describe('Wave 2: AI orchestration bridge and Executor HTTP handoff', () => {
  let ctx: TestContext;
  let aiServer: HttpServer;
  let aiUrl: string;
  const receivedHeaders: Array<string | undefined> = [];
  const receivedBodies: Record<string, unknown>[] = [];
  let investigateResponseOverride: Record<string, unknown> | null = null;

  beforeAll(async () => {
    aiServer = createServer((req, res) => {
      receivedHeaders.push(req.headers.authorization);
      let raw = '';
      req.on('data', (chunk) => {
        raw += String(chunk);
      });
      req.on('end', () => {
        const body = raw ? JSON.parse(raw) : {};
        receivedBodies.push({ url: req.url, body });
        res.setHeader('Content-Type', 'application/json');

        if (req.url === '/internal/investigate') {
          res.end(
            JSON.stringify(
              investigateResponseOverride ?? {
                verdict: 'fault',
                inconclusive: false,
                rootCause: 'Bad deploy leaked token gsk_1234567890abcdefghijklmnop',
                confidence: 0.87,
                summary: 'Checkout latency jumped after deploy.',
                evidence: [
                  {
                    type: 'log',
                    query: '{service="checkout"}',
                    excerpt: 'DB auth error password=MySecretPass',
                    sourceRef: 'loki:stream-1',
                    service: 'checkout',
                  },
                ],
                hypotheses: [
                  {
                    culprit: 'checkout deploy v2',
                    summary: 'Timeout regression',
                    score: 0.87,
                    rank: 1,
                    scoreBreakdown: {
                      anomalyStrength: 0.9,
                      onsetOrder: 0.9,
                      graphPosition: 0.8,
                      deployProximity: 1,
                      logNovelty: 0.7,
                      similarIncident: 0.5,
                    },
                    evidenceIds: [],
                    criticStatus: 'supported',
                  },
                ],
                agentSteps: [
                  {
                    agent: 'planner',
                    provider: 'ollama',
                    model: 'llama3.2',
                    outputSummary: 'Planned parallel telemetry checks',
                    tokens: 150,
                    latencyMs: 320,
                    status: 'succeeded',
                    stepIndex: 0,
                  },
                ],
                proposedAction: {
                  type: 'rollback',
                  risk: 'high',
                  params: { service: 'checkout', targetSha: 'aaa1111' },
                },
              },
            ),
          );
          return;
        }

        if (req.url === '/internal/knowledge/search') {
          res.end(
            JSON.stringify({
              query: body.query,
              citations: [
                {
                  chunkId: `${body.orgId}:chunk-1`,
                  docId: 'doc-1',
                  title: 'Checkout Runbook',
                  heading: 'Rollback',
                  sourcePath: 'runbooks/checkout.md',
                  excerpt: 'Rollback bad SHA immediately',
                  score: 0.92,
                },
              ],
              noRelevantMatch: false,
            }),
          );
          return;
        }

        if (req.url === '/internal/postmortem/generate') {
          res.end(
            JSON.stringify({
              title: 'Draft PM: Checkout regression',
              summary: 'Summary text',
              impact: '5xx spike for 4 minutes',
              rootCause: 'Connection leak in v2',
            }),
          );
          return;
        }

        res.statusCode = 404;
        res.end(JSON.stringify({ error: 'not found' }));
      });
    });

    await new Promise<void>((resolve) => {
      aiServer.listen(0, '127.0.0.1', () => {
        const port = (aiServer.address() as AddressInfo).port;
        aiUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });

    ctx = await createTestContext({
      envOverrides: {
        AI_SERVICE_URL: aiUrl,
      },
    });
  });

  beforeEach(async () => {
    await ctx.resetDb();
    receivedHeaders.length = 0;
    receivedBodies.length = 0;
    investigateResponseOverride = null;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => aiServer.close(() => resolve()));
    await ctx.close();
  });

  it('calls /internal/investigate with bearer auth, redacts secrets, persists evidence/hypotheses/steps, and drafts postmortem', async () => {
    const incident = await IncidentModel.create({
      orgId: 'org-ai',
      title: 'Checkout latency spike',
      severity: 'high',
      status: 'open',
      services: ['checkout'],
      startedAt: new Date(),
      alertCount: 3,
    });

    const bridge = new AiServiceBridge({
      AI_SERVICE_URL: aiUrl,
      INTERNAL_SERVICE_TOKEN: ctx.env.INTERNAL_SERVICE_TOKEN,
    });

    const result = await bridge.runInvestigation({
      orgId: 'org-ai',
      incidentId: incident._id.toString(),
    });
    expect(result).not.toBeNull();
    expect(receivedHeaders[0]).toBe(`Bearer ${ctx.env.INTERNAL_SERVICE_TOKEN}`);

    const updatedInc = await IncidentModel.findById(incident._id);
    expect(updatedInc?.status).toBe('awaiting_approval');
    expect(updatedInc?.rootCause).not.toContain('gsk_1234567890abcdefghijklmnop');

    const evDocs = await EvidenceModel.find({ orgId: 'org-ai', incidentId: incident._id.toString() });
    expect(evDocs).toHaveLength(1);
    expect(evDocs[0]?.excerpt).not.toContain('MySecretPass');

    const hypDocs = await HypothesisModel.find({ orgId: 'org-ai', incidentId: incident._id.toString() });
    expect(hypDocs).toHaveLength(1);

    const stepDocs = await AgentStepModel.find({ orgId: 'org-ai', incidentId: incident._id.toString() });
    expect(stepDocs).toHaveLength(1);
    expect(stepDocs[0]?.provider).toBe('ollama');

    const kb = await bridge.searchKnowledge({ orgId: 'org-ai', query: 'rollback', topK: 3 });
    expect(kb.citations[0]?.chunkId).toBe('org-ai:chunk-1');

    const pmId = await bridge.generatePostmortemDraft({
      orgId: 'org-ai',
      incidentId: incident._id.toString(),
    });
    expect(pmId).toBeTruthy();
    const pmDoc = await PostmortemModel.findById(pmId);
    expect(pmDoc?.status).toBe('draft');
    expect(pmDoc?.orgId).toBe('org-ai');

    // Verify strict InvestigationInput(extra='forbid') payload keys sent to /internal/investigate
    const invCall = receivedBodies.find((b) => b['url'] === '/internal/investigate');
    const invBody = invCall?.['body'] as Record<string, unknown>;
    expect(invBody).toBeDefined();
    expect(invBody).not.toHaveProperty('severity');
    expect(invBody).not.toHaveProperty('startedAt');
    expect(invBody).toHaveProperty('timeRange');
    expect(invBody).toHaveProperty('serviceDependencies');
    expect(invBody).toHaveProperty('alerts');
    expect(invBody).toHaveProperty('deployments');
    expect(invBody).toHaveProperty('logs');
    expect(invBody).toHaveProperty('metrics');
    expect(invBody).toHaveProperty('traces');
    expect(invBody['missingSignals']).toEqual(['metrics', 'logs', 'traces']);

    // Verify PostmortemGenerateInput includes title/impact/timeline/evidenceIds/actionsTaken
    const pmCall = receivedBodies.find((b) => b['url'] === '/internal/postmortem/generate');
    const pmBody = pmCall?.['body'] as Record<string, unknown>;
    expect(pmBody['title']).toBe('Checkout latency spike');
    expect(pmBody).toHaveProperty('impact');
    expect(pmBody).toHaveProperty('timeline');
    expect(pmBody).toHaveProperty('evidenceIds');
    expect(pmBody).toHaveProperty('actionsTaken');
  });

  it('handles verdict=no_incident and proposedAction.type=none accurately', async () => {
    const incident = await IncidentModel.create({
      orgId: 'org-ai',
      title: 'Quiet control window',
      severity: 'low',
      status: 'open',
      services: ['catalog'],
      startedAt: new Date(),
      alertCount: 0,
    });
    const bridge = new AiServiceBridge({
      AI_SERVICE_URL: aiUrl,
      INTERNAL_SERVICE_TOKEN: ctx.env.INTERNAL_SERVICE_TOKEN,
    });

    investigateResponseOverride = {
      verdict: 'no_incident',
      inconclusive: false,
      rootCause: null,
      confidence: 0.9,
      summary: 'All telemetry nominal.',
      proposedAction: { type: 'none', risk: 'low', params: {} },
    };
    await bridge.runInvestigation({ orgId: 'org-ai', incidentId: incident._id.toString() });
    const afterNoInc = await IncidentModel.findById(incident._id);
    expect(afterNoInc?.status).toBe('resolved');
    expect(afterNoInc?.inconclusive).toBe(false);
    expect(afterNoInc?.rootCause).toBeNull();

    const faultNoAction = await IncidentModel.create({
      orgId: 'org-ai',
      title: 'Minor degradation',
      severity: 'medium',
      status: 'open',
      services: ['catalog'],
      startedAt: new Date(),
      alertCount: 1,
    });
    investigateResponseOverride = {
      verdict: 'fault',
      inconclusive: false,
      rootCause: 'Transient GC pause',
      confidence: 0.6,
      summary: 'Observe before acting.',
      proposedAction: { type: 'none', risk: 'low', params: {} },
    };
    await bridge.runInvestigation({ orgId: 'org-ai', incidentId: faultNoAction._id.toString() });
    const afterFaultNone = await IncidentModel.findById(faultNoAction._id);
    expect(afterFaultNone?.status).toBe('investigating');
    expect(afterFaultNone?.inconclusive).toBe(false);
  });
});
