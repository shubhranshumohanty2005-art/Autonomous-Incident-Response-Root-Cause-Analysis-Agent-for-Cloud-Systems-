/**
 * Local HMAC signing & payload-normalizing relay for Alertmanager -> OpsPilot API.
 *
 * Alertmanager's native webhook_configs cannot compute HMAC-SHA256 headers and sends
 * Alertmanager v4 webhook JSON. This relay normalizes alerts to OpsPilot's
 * IngestAlertsRequestSchema, signs with WEBHOOK_HMAC_SECRET, and forwards to API :4000.
 */
import crypto from 'node:crypto';
import http from 'node:http';

const LISTEN_HOST = process.env.LISTEN_HOST || '0.0.0.0';
const LISTEN_PORT = Number(process.env.LISTEN_PORT || 9094);
const UPSTREAM_URL = process.env.UPSTREAM_URL || 'http://127.0.0.1:4000/api/v1/ingest/alerts';
const SECRET = (process.env.WEBHOOK_HMAC_SECRET || '').trim().replace(/^["']|["']$/g, '');

if (!SECRET) {
  console.error('[hmac-relay] WEBHOOK_HMAC_SECRET is required');
  process.exit(1);
}

const VALID_SEVERITIES = new Set(['info', 'low', 'medium', 'high', 'critical']);
const VALID_SIGNALS = new Set(['metric', 'log', 'trace', 'deploy', 'anomaly']);

function normalizePayload(rawJson) {
  // Pass through if already in OpsPilot ingest format
  if (rawJson && rawJson.source === 'alertmanager' && Array.isArray(rawJson.alerts)) {
    return rawJson;
  }
  const incoming = Array.isArray(rawJson?.alerts) ? rawJson.alerts : [];
  const alerts = incoming.map((a, idx) => {
    const labels = a.labels && typeof a.labels === 'object' ? a.labels : {};
    const annotations = a.annotations && typeof a.annotations === 'object' ? a.annotations : {};
    const rawSev = String(labels.severity || 'medium').toLowerCase();
    const severity = VALID_SEVERITIES.has(rawSev)
      ? rawSev
      : rawSev === 'warning'
        ? 'medium'
        : rawSev === 'error'
          ? 'high'
          : 'medium';
    const rawSig = String(labels.signal || 'metric').toLowerCase();
    const signal = VALID_SIGNALS.has(rawSig) ? rawSig : 'metric';
    const service = String(labels.service || labels.job || 'unknown')
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, '-');
    return {
      fingerprint: String(a.fingerprint || `${labels.alertname || 'alert'}-${service}-${idx}`),
      service,
      signal,
      severity,
      category: String(labels.category || labels.alertname || 'alert'),
      value: Number.isFinite(Number(labels.value)) ? Number(labels.value) : 1,
      threshold: Number.isFinite(Number(labels.threshold)) ? Number(labels.threshold) : 0,
      summary: String(annotations.summary || annotations.description || labels.alertname || 'Alert'),
      labels: Object.fromEntries(
        Object.entries(labels).map(([k, v]) => [String(k), String(v)]),
      ),
      startsAt: a.startsAt ? new Date(a.startsAt).toISOString() : new Date().toISOString(),
      ...(a.endsAt && !String(a.endsAt).startsWith('0001-')
        ? { endsAt: new Date(a.endsAt).toISOString() }
        : {}),
    };
  });
  return { source: 'alertmanager', alerts };
}

const server = http.createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/health/live') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', service: 'alertmanager-hmac-relay' }));
    return;
  }

  if (req.method !== 'POST') {
    res.writeHead(405, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'method_not_allowed' }));
    return;
  }

  const chunks = [];
  req.on('data', (chunk) => chunks.push(chunk));
  req.on('end', async () => {
    let bodyString = Buffer.concat(chunks).toString('utf8');
    try {
      const parsed = JSON.parse(bodyString);
      const normalized = normalizePayload(parsed);
      if (normalized.alerts.length === 0) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ accepted: 0, deduplicated: 0, jobIds: [] }));
        return;
      }
      bodyString = JSON.stringify(normalized);
    } catch {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid_json' }));
      return;
    }

    const timestamp = String(Math.floor(Date.now() / 1000));
    const signingPayload = `${timestamp}.${bodyString}`;
    const signature = crypto
      .createHmac('sha256', SECRET)
      .update(signingPayload)
      .digest('hex');

    try {
      const upstreamRes = await fetch(UPSTREAM_URL, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-opspilot-timestamp': timestamp,
          'x-opspilot-signature': `sha256=${signature}`,
        },
        body: bodyString,
      });
      const responseText = await upstreamRes.text();
      res.writeHead(upstreamRes.status, { 'content-type': 'application/json' });
      res.end(responseText);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'upstream_unreachable';
      console.error(`[hmac-relay] failed to forward alert: ${message}`);
      res.writeHead(502, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'bad_gateway', message }));
    }
  });
});

server.listen(LISTEN_PORT, LISTEN_HOST, () => {
  console.info(
    `[hmac-relay] listening on http://${LISTEN_HOST}:${LISTEN_PORT} -> ${UPSTREAM_URL}`,
  );
});
