import { test, expect, type Page, type Route } from '@playwright/test';

type Role = 'viewer' | 'operator' | 'admin';

const nowIso = () => new Date().toISOString();
const plusMinutesIso = (min: number) => new Date(Date.now() + min * 60_000).toISOString();

const XSS_PAYLOAD =
  '<script>window.__opspilotXssRan = true;</script><img src="x" onerror="window.__opspilotXssRan = true" /> upstream_timeout calling payment';

function makeUser(role: Role) {
  return {
    id: `usr-e2e-${role}`,
    orgId: 'org-e2e',
    firebaseUid: `fb-e2e-${role}`,
    email: `${role}@opspilot.local`,
    emailVerified: true,
    totpEnabled: false,
    name: `E2E ${role.toUpperCase()}`,
    photo: null,
    role,
    lastLoginAt: nowIso(),
    createdAt: nowIso(),
    updatedAt: nowIso(),
  };
}

function makeIncidentDetail() {
  const incident = {
    id: 'inc-e2e-001',
    title: 'Checkout 504 timeout spike after deploy v1.4.2-bad',
    severity: 'critical',
    status: 'investigating',
    services: ['checkout', 'gateway'],
    startedAt: nowIso(),
    detectedAt: nowIso(),
    resolvedAt: null,
    rootCause: 'Deploy 9f8e7d6c5b4a lowered checkout payment timeout to 50ms.',
    confidence: 0.91,
    alertCount: 5,
    summary: '504 timeout surge on checkout calling payment.',
    inconclusive: false,
    createdAt: nowIso(),
    updatedAt: nowIso(),
  };

  return {
    incident,
    evidence: [
      {
        id: 'ev-e2e-log-01',
        incidentId: incident.id,
        type: 'log',
        query: '{service="checkout"} |= "upstream_timeout"',
        excerpt: XSS_PAYLOAD,
        timeRange: { start: nowIso(), end: nowIso() },
        sourceRef: 'loki://checkout/stream-1',
        service: 'checkout',
        untrusted: true,
        createdAt: nowIso(),
      },
      {
        id: 'ev-e2e-dep-01',
        incidentId: incident.id,
        type: 'deploy',
        query: 'git diff 1a2b3c4d5e6f..9f8e7d6c5b4a',
        excerpt: '- upstreamTimeoutMs: 2000\n+ upstreamTimeoutMs: 50',
        timeRange: { start: nowIso(), end: nowIso() },
        sourceRef: 'git://checkout/9f8e7d6c5b4a',
        service: 'checkout',
        untrusted: true,
        createdAt: nowIso(),
      },
    ],
    hypotheses: [
      {
        id: 'hyp-e2e-01',
        incidentId: incident.id,
        culprit: 'checkout bad deploy (9f8e7d6c5b4a)',
        summary: 'Reduced upstream payment HTTP timeout from 2000ms to 50ms.',
        score: 0.91,
        rank: 1,
        scoreBreakdown: {
          anomalyStrength: 0.88,
          onsetOrder: 1.0,
          graphPosition: 0.82,
          deployProximity: 0.96,
          logNovelty: 0.9,
          similarIncident: 0.85,
        },
        evidenceIds: ['ev-e2e-log-01', 'ev-e2e-dep-01'],
        counterEvidenceIds: [],
        criticStatus: 'supported',
        criticNote: 'Verified against real deploy diff and timeout logs.',
        createdAt: nowIso(),
      },
    ],
    agentSteps: [
      {
        id: 'step-e2e-01',
        incidentId: incident.id,
        agent: 'logs',
        provider: 'recorded',
        model: 'e2e-fixture',
        tool: 'loki.query_range',
        outputSummary: 'Detected upstream_timeout errors starting right after deploy 9f8e7d6c5b4a.',
        tokens: 180,
        latencyMs: 240,
        status: 'succeeded',
        stepIndex: 0,
        startedAt: nowIso(),
        finishedAt: nowIso(),
      },
    ],
    actions: [
      {
        id: 'act-e2e-01',
        incidentId: incident.id,
        type: 'rollback',
        params: {
          service: 'checkout',
          currentVersion: 'v1.4.2-bad',
          currentSha: '9f8e7d6c5b4a',
          targetVersion: 'v1.4.1',
          targetSha: '1a2b3c4d5e6f',
        },
        risk: 'medium',
        status: 'pending',
        dryRunResult: {
          summary: 'Dry-run rollback of checkout from v1.4.2-bad (9f8e7d6c5b4a) to v1.4.1 (1a2b3c4d5e6f).',
          expectedEffect: 'Restores upstream payment timeout to 2000ms and clears 504 errors.',
          warnings: ['Active in-flight requests may briefly retry during rolling swap.'],
        },
        rollbackPlan: 'Re-apply v1.4.2-bad (9f8e7d6c5b4a) via executor if post-rollback error rate increases.',
        requestedBy: 'opspilot-ai',
        approvedBy: null,
        rejectedBy: null,
        rejectionReason: null,
        expiresAt: plusMinutesIso(5),
        createdAt: nowIso(),
        updatedAt: nowIso(),
      },
    ],
    postmortemId: 'pm-e2e-01',
  };
}

function makePostmortem() {
  return {
    id: 'pm-e2e-01',
    incidentId: 'inc-e2e-001',
    title: 'Checkout 504 outage after aggressive timeout deploy',
    status: 'draft',
    summary: 'Deploy 9f8e7d6c5b4a reduced payment HTTP timeout to 50ms.',
    impact: '28% of checkout POST requests failed with 504 for 6 minutes.',
    rootCause: 'Missing config guardrail allowed timeout below payment p50 latency.',
    timeline: [
      { timestamp: nowIso(), event: 'Deploy 9f8e7d6c5b4a rolled out to checkout', source: 'ci' },
      { timestamp: nowIso(), event: 'UpstreamTimeoutSpike fired', source: 'alertmanager' },
    ],
    actionsTaken: ['Rolled back checkout from v1.4.2-bad to v1.4.1'],
    followUps: [
      {
        id: 'fu-1',
        title: 'Add CI validation enforcing payment timeout >= 500ms',
        owner: 'checkout-team',
        priority: 'p1',
        status: 'open',
      },
    ],
    lessonsLearned: ['Automated canary latency checks should block aggressive timeout changes.'],
    evidenceIds: ['ev-e2e-log-01', 'ev-e2e-dep-01'],
    editedBy: 'operator@opspilot.local',
    createdAt: nowIso(),
    updatedAt: nowIso(),
  };
}

async function mockApi(
  page: Page,
  options: { role: Role; authenticated: boolean },
) {
  let authed = options.authenticated;
  const user = makeUser(options.role);
  const detail = makeIncidentDetail();
  const postmortem = makePostmortem();

  const json = (route: Route, body: unknown, status = 200) =>
    route.fulfill({
      status,
      contentType: 'application/json',
      body: JSON.stringify(body),
    });

  await page.route('**/api/v1/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace(/^\/api\/v1/, '');

    if (path === '/auth/me') {
      if (!authed) return json(route, { error: { code: 'UNAUTHORIZED', message: 'Not signed in', requestId: 'r1' } }, 401);
      return json(route, { user, csrfToken: 'csrf-e2e', trustedDevice: false });
    }
    if (path === '/auth/session' && req.method() === 'POST') {
      return json(route, {
        status: 'otp_required',
        challengeId: 'chal-e2e-01',
        emailMasked: `${options.role[0]}***@opspilot.local`,
        resendAfterSeconds: 60,
      });
    }
    if (path === '/auth/otp/verify' && req.method() === 'POST') {
      const payload = JSON.parse(req.postData() ?? '{}') as { code?: string };
      if (payload.code !== '123456') {
        return json(route, { error: { code: 'INVALID_OTP', message: 'Invalid verification code.', requestId: 'r2' } }, 401);
      }
      authed = true;
      return json(route, {
        user,
        csrfToken: 'csrf-e2e',
        trustedDeviceExpiresAt: plusMinutesIso(7 * 24 * 60),
      });
    }
    if (path === '/overview') {
      return json(route, {
        openIncidents: 1,
        criticalIncidents: 1,
        pendingActions: 1,
        healthyServices: 3,
        totalServices: 4,
        mttdSeconds: 45,
        noiseReductionRatio: 0.72,
        killSwitchActive: false,
        recentTrend: [],
        severityBreakdown: { critical: 1, high: 0, medium: 0, low: 0 },
      });
    }
    if (path === '/services') {
      return json(route, {
        items: [
          {
            id: 'svc-checkout',
            name: 'checkout',
            tier: 'tier-0',
            healthStatus: 'degraded',
            owner: 'orders-core',
            dependencies: ['payment'],
            currentVersion: 'v1.4.2-bad',
            errorRate: 0.28,
            latencyP95Ms: 540,
            updatedAt: nowIso(),
          },
        ],
        page: 1,
        limit: 20,
        total: 1,
        totalPages: 1,
      });
    }
    if (path === '/incidents') {
      return json(route, {
        items: [detail.incident],
        page: 1,
        limit: 20,
        total: 1,
        totalPages: 1,
      });
    }
    if (path === `/incidents/${detail.incident.id}/timeline`) {
      return json(route, {
        items: [
          {
            id: 'tl-1',
            timestamp: nowIso(),
            kind: 'deploy',
            title: 'Deploy 9f8e7d6c5b4a activated on checkout',
            detail: 'v1.4.1 -> v1.4.2-bad',
          },
        ],
      });
    }
    if (path === `/incidents/${detail.incident.id}`) {
      return json(route, detail);
    }
    if (path === '/actions') {
      return json(route, {
        items: detail.actions,
        page: 1,
        limit: 20,
        total: detail.actions.length,
        totalPages: 1,
      });
    }
    if (path === '/postmortems') {
      return json(route, {
        items: [postmortem],
        page: 1,
        limit: 20,
        total: 1,
        totalPages: 1,
      });
    }

    return json(route, { items: [], page: 1, limit: 20, total: 0, totalPages: 1 });
  });
}

test('2. Incident detail displays evidence, hypotheses, score breakdown, and untrusted warning', async ({ page }) => {
  await mockApi(page, { role: 'operator', authenticated: true });
  await page.goto('/incidents/inc-e2e-001');

  await expect(page.getByRole('heading', { name: 'Checkout 504 timeout spike after deploy v1.4.2-bad' })).toBeVisible();
  await expect(page.getByText('checkout bad deploy (9f8e7d6c5b4a)')).toBeVisible();
  await expect(page.getByText('Critic: supported')).toBeVisible();
  await expect(page.getByText('Score Breakdown (%)')).toBeVisible();
  await expect(page.getByText('Untrusted External Data')).toBeVisible();
  await expect(page.getByText('ev-e2e-log-01', { exact: true })).toBeVisible();
});

test('3. XSS script-injection payload in log evidence does NOT execute', async ({ page }) => {
  await mockApi(page, { role: 'operator', authenticated: true });
  await page.goto('/incidents/inc-e2e-001');

  // Assert escaped literal text is shown, and no script/onerror ran
  await expect(page.getByText('<script>window.__opspilotXssRan = true;</script>', { exact: false })).toBeVisible();
  const xssRan = await page.evaluate(() => Boolean((window as unknown as Record<string, unknown>).__opspilotXssRan));
  expect(xssRan).toBe(false);
});

test('4. Viewer role cannot access Approvals queue or approve actions on incident detail', async ({ page }) => {
  await mockApi(page, { role: 'viewer', authenticated: true });

  await page.goto('/approvals');
  await expect(page.getByRole('heading', { name: 'Access restricted' })).toBeVisible();
  await expect(page.getByText('Your current role is')).toBeVisible();

  await page.goto('/incidents/inc-e2e-001');
  const approveBtn = page.getByRole('button', { name: 'Approve Action' });
  await expect(approveBtn).toBeVisible();
  await expect(approveBtn).toBeDisabled();
});

test('5. Approval modal displays target service, versions, dry-run diff, and rollback plan', async ({ page }) => {
  await mockApi(page, { role: 'approver', authenticated: true });
  await page.goto('/approvals');

  await expect(page.getByRole('heading', { name: 'Approvals Queue' })).toBeVisible();
  await page.getByRole('button', { name: 'Approve', exact: true }).click();

  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('Confirm Action-Bound Approval')).toBeVisible();
  await expect(dialog.getByText('checkout')).toBeVisible();
  await expect(dialog.getByText('v1.4.2-bad').first()).toBeVisible();
  await expect(dialog.getByText('v1.4.1').first()).toBeVisible();
  await expect(dialog.getByText('Re-apply v1.4.2-bad (9f8e7d6c5b4a) via executor', { exact: false })).toBeVisible();
});

test('6. Postmortem Markdown export triggers .md download with review sections', async ({ page }) => {
  await mockApi(page, { role: 'operator', authenticated: true });
  await page.goto('/postmortems');

  await expect(page.getByRole('heading', { name: 'Blameless Postmortems' })).toBeVisible();

  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export Markdown' }).click();
  const download = await downloadPromise;

  expect(download.suggestedFilename()).toBe('pm-e2e-01.md');
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  if (stream) {
    for await (const chunk of stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
  }
  const markdown = Buffer.concat(chunks).toString('utf-8');
  expect(markdown).toContain('# Checkout 504 outage after aggressive timeout deploy');
  expect(markdown).toContain('## Root Cause (Blameless)');
  expect(markdown).toContain('Add CI validation enforcing payment timeout >= 500ms');
});
