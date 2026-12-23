/**
 * Optional local-dev HMAC signing relay for Alertmanager -> OpsPilot API.
 *
 * Alertmanager's native webhook_configs cannot compute HMAC-SHA256 signatures.
 * Start this lightweight relay when testing signed webhook ingestion locally:
 *
 *   WEBHOOK_HMAC_SECRET=your-secret \
 *   UPSTREAM_URL=http://localhost:4000/api/v1/ingest/alerts \
 *   node infra/alertmanager/hmac-relay.mjs
 *
 * Then point Alertmanager's webhook url to `http://host.docker.internal:9094/alerts`.
 */
import crypto from 'node:crypto';
import http from 'node:http';

const LISTEN_HOST = process.env.LISTEN_HOST || '127.0.0.1';
const LISTEN_PORT = Number(process.env.LISTEN_PORT || 9094);
const UPSTREAM_URL = process.env.UPSTREAM_URL || 'http://127.0.0.1:4000/api/v1/ingest/alerts';
const SECRET = process.env.WEBHOOK_HMAC_SECRET || '';

if (!SECRET) {
  console.error('[hmac-relay] WEBHOOK_HMAC_SECRET is required');
  process.exit(1);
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
    const rawBody = Buffer.concat(chunks);
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signingPayload = `${timestamp}.${rawBody.toString('utf8')}`;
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
        body: rawBody,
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
