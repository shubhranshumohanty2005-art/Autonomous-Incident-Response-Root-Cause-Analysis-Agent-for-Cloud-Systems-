const GATEWAY_URL = (process.env.GATEWAY_URL || 'http://gateway:8100').replace(/\/+$/, '');
const REQUESTS_PER_SECOND = Math.max(0.5, Number(process.env.REQUESTS_PER_SECOND || 4));
const CHECKOUT_RATIO = Math.max(0, Math.min(1, Number(process.env.CHECKOUT_RATIO || 0.45)));
const REQUEST_TIMEOUT_MS = Math.max(500, Number(process.env.REQUEST_TIMEOUT_MS || 5000));
const STATS_INTERVAL_MS = Math.max(5000, Number(process.env.STATS_INTERVAL_MS || 15000));

let running = true;
let stats = {
  ok: 0,
  errors: 0,
  browse: 0,
  checkout: 0,
  totalLatencyMs: 0,
};

function log(level, event, msg, fields = {}) {
  process.stdout.write(
    `${JSON.stringify({
      timestamp: new Date().toISOString(),
      level,
      service: 'loadgen',
      event,
      msg,
      ...fields,
    })}\n`,
  );
}

async function sendOne() {
  const isCheckout = Math.random() < CHECKOUT_RATIO;
  const endpoint = isCheckout ? '/checkout' : '/browse';
  const method = isCheckout ? 'POST' : 'GET';
  const start = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const res = await fetch(`${GATEWAY_URL}${endpoint}`, {
      method,
      headers: isCheckout ? { 'content-type': 'application/json' } : undefined,
      body: isCheckout ? JSON.stringify({ itemId: 'item-1', quantity: 1 }) : undefined,
      signal: controller.signal,
    });
    await res.text();
    const latencyMs = Date.now() - start;
    stats.totalLatencyMs += latencyMs;
    if (isCheckout) stats.checkout += 1;
    else stats.browse += 1;
    if (res.ok) {
      stats.ok += 1;
    } else {
      stats.errors += 1;
    }
  } catch {
    stats.totalLatencyMs += Date.now() - start;
    stats.errors += 1;
  } finally {
    clearTimeout(timer);
  }
}

const intervalMs = Math.max(50, Math.round(1000 / REQUESTS_PER_SECOND));
log('info', 'loadgen_started', `generating ${REQUESTS_PER_SECOND} req/s against ${GATEWAY_URL}`, {
  gateway_url: GATEWAY_URL,
  requests_per_second: REQUESTS_PER_SECOND,
  checkout_ratio: CHECKOUT_RATIO,
});

const trafficTimer = setInterval(() => {
  if (!running) return;
  void sendOne();
}, intervalMs);

const statsTimer = setInterval(() => {
  const total = stats.ok + stats.errors;
  const avgLatencyMs = total > 0 ? Number((stats.totalLatencyMs / total).toFixed(1)) : 0;
  log('info', 'loadgen_stats', 'traffic summary', {
    ok: stats.ok,
    errors: stats.errors,
    browse: stats.browse,
    checkout: stats.checkout,
    avg_latency_ms: avgLatencyMs,
  });
  stats = { ok: 0, errors: 0, browse: 0, checkout: 0, totalLatencyMs: 0 };
}, STATS_INTERVAL_MS);

function shutdown() {
  running = false;
  clearInterval(trafficTimer);
  clearInterval(statsTimer);
  log('info', 'loadgen_stopped', 'shutting down');
  process.exit(0);
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
