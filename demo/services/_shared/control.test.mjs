import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVICES_DIR = path.resolve(__dirname, '..');
const TEST_TOKEN = 'test-control-token-local-only';

const SERVICE_DEFS = [
  { name: 'gateway', entry: 'gateway/server.js', port: 8120, flag: 'checkout_retry', baselineSha: '4c5d6e7f8a9b' },
  { name: 'catalog', entry: 'catalog/server.js', port: 8121, flag: 'catalog_cache', baselineSha: '2b3c4d5e6f7a' },
  { name: 'checkout', entry: 'checkout/server.js', port: 8122, flag: 'strict_payment_timeout', baselineSha: '1a2b3c4d5e6f' },
  { name: 'payment', entry: 'payment/server.js', port: 8123, flag: 'fraud_check_strict', baselineSha: '7d6e5f4a3b2c' },
];

async function waitForReady(port, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/health/ready`);
      if (res.ok) return;
    } catch {
      // retry until ready
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Service on port ${port} did not become ready within ${timeoutMs}ms`);
}

function startService(def) {
  const child = spawn(process.execPath, [path.join(SERVICES_DIR, def.entry)], {
    env: {
      ...process.env,
      PORT: String(def.port),
      DEMO_CONTROL_TOKEN: TEST_TOKEN,
      OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:19999',
      CATALOG_URL: 'http://127.0.0.1:8121',
      CHECKOUT_URL: 'http://127.0.0.1:8122',
      PAYMENT_URL: 'http://127.0.0.1:8123',
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  return child;
}

async function stopService(child) {
  if (!child || child.exitCode !== null) return;
  child.kill('SIGTERM');
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      resolve();
    }, 3000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function postControl(port, route, body, token = TEST_TOKEN) {
  const headers = { 'content-type': 'application/json' };
  if (token !== null) headers['x-demo-control-token'] = token;
  const res = await fetch(`http://127.0.0.1:${port}${route}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  const json = await res.json();
  return { status: res.status, json };
}

async function getMetrics(port) {
  const res = await fetch(`http://127.0.0.1:${port}/metrics`);
  assert.equal(res.status, 200);
  return res.text();
}

test('all 4 demo services enforce auth, execute all 4 control actions, update Prometheus metrics, and revert cleanly', async () => {
  const children = [];
  try {
    for (const def of SERVICE_DEFS) {
      children.push(startService(def));
    }
    await Promise.all(SERVICE_DEFS.map((d) => waitForReady(d.port)));

    for (const def of SERVICE_DEFS) {
      // 1. Auth enforcement: missing and wrong token must 401
      const noTok = await fetch(`http://127.0.0.1:${def.port}/_control/status`);
      assert.equal(noTok.status, 401, `${def.name}: missing token must return 401`);
      const badTok = await postControl(def.port, '/_control/restart', { reason: 'x' }, 'wrong-token');
      assert.equal(badTok.status, 401, `${def.name}: wrong token must return 401`);

      // 2. Status works with valid token
      const stRes = await fetch(`http://127.0.0.1:${def.port}/_control/status`, {
        headers: { 'x-demo-control-token': TEST_TOKEN },
      });
      assert.equal(stRes.status, 200);
      const initial = await stRes.json();
      assert.equal(initial.service, def.name);
      assert.equal(initial.commitSha, def.baselineSha);
      assert.equal(initial.replicas, 1);

      // 3. Scale (executor nested envelope) + revert (flat payload) + Prometheus gauge
      const scaleUp = await postControl(def.port, '/_control/scale', {
        service: def.name,
        targetVersion: 'scale-4',
        params: { targetReplicas: 4 },
      });
      assert.equal(scaleUp.status, 200, `${def.name}: scale envelope failed`);
      assert.equal(scaleUp.json.targetReplicas, 4);
      assert.ok(scaleUp.json.summary.includes('4'));
      let metrics = await getMetrics(def.port);
      assert.match(metrics, new RegExp(`demo_replicas\\{service="${def.name}"\\} 4`));

      const scaleBad = await postControl(def.port, '/_control/scale', { targetReplicas: 99 });
      assert.equal(scaleBad.status, 400);

      const scaleRevert = await postControl(def.port, '/_control/scale', { targetReplicas: 1 });
      assert.equal(scaleRevert.status, 200);
      metrics = await getMetrics(def.port);
      assert.match(metrics, new RegExp(`demo_replicas\\{service="${def.name}"\\} 1`));

      // 4. Feature flag (executor nested envelope) + revert + Prometheus gauge
      const initialFlag = Boolean(initial.featureFlags[def.flag]);
      const flagFlip = await postControl(def.port, '/_control/feature-flag', {
        service: def.name,
        targetVersion: `flag-${!initialFlag}`,
        params: { flagKey: def.flag, enabled: !initialFlag },
      });
      assert.equal(flagFlip.status, 200, `${def.name}: feature-flag envelope failed`);
      assert.equal(flagFlip.json.enabled, !initialFlag);
      metrics = await getMetrics(def.port);
      assert.match(
        metrics,
        new RegExp(`demo_feature_flag_enabled\\{service="${def.name}",flag_key="${def.flag}"\\} ${!initialFlag ? 1 : 0}`),
      );

      const flagRevert = await postControl(def.port, '/_control/feature-flag', {
        flagKey: def.flag,
        enabled: initialFlag,
      });
      assert.equal(flagRevert.status, 200);
      metrics = await getMetrics(def.port);
      assert.match(
        metrics,
        new RegExp(`demo_feature_flag_enabled\\{service="${def.name}",flag_key="${def.flag}"\\} ${initialFlag ? 1 : 0}`),
      );

      // 5. Bad deploy -> restart clears runtime chaos ONLY (does not undo bad_deploy) -> rollback reverts bad_deploy
      const chaosBadDeploy = await postControl(def.port, '/_control/chaos', {
        mode: 'bad_deploy',
        commitSha: 'deadbeef1234',
        version: 'v9.9.9-bad',
        upstreamTimeoutMs: 50,
      });
      assert.equal(chaosBadDeploy.status, 200);

      const chaosLatency = await postControl(def.port, '/_control/chaos', {
        mode: 'latency',
        latencyMs: 250,
      });
      assert.equal(chaosLatency.status, 200);

      const restart = await postControl(def.port, '/_control/restart', {
        service: def.name,
        targetVersion: 'restart',
        params: { reason: 'unit_test' },
      });
      assert.equal(restart.status, 200);
      assert.equal(restart.json.status.activeChaos.latency, null, `${def.name}: restart must clear latency chaos`);
      assert.equal(restart.json.status.commitSha, 'deadbeef1234', `${def.name}: restart must NOT silently undo bad_deploy`);
      assert.equal(restart.json.status.restartCount, 1);
      metrics = await getMetrics(def.port);
      assert.match(metrics, new RegExp(`demo_restarts_total\\{service="${def.name}"\\} 1`));

      const invalidRollback = await postControl(def.port, '/_control/rollback', { targetSha: 'rm -rf /' });
      assert.equal(invalidRollback.status, 400);

      const rollback = await postControl(def.port, '/_control/rollback', {
        service: def.name,
        targetVersion: def.baselineSha,
        params: { targetSha: def.baselineSha },
      });
      assert.equal(rollback.status, 200);
      assert.equal(rollback.json.after.commitSha, def.baselineSha);
      assert.equal(rollback.json.status.activeChaos.bad_deploy, null);
      assert.equal(rollback.json.status.rollbackCount, 1);
      metrics = await getMetrics(def.port);
      assert.match(metrics, new RegExp(`demo_rollbacks_total\\{service="${def.name}"\\} 1`));
      assert.match(metrics, new RegExp(`demo_service_info\\{service="${def.name}",.*commit_sha="${def.baselineSha}"`));
    }
  } finally {
    await Promise.all(children.map((c) => stopService(c)));
  }
});
