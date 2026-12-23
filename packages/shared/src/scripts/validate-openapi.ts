import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const __dirname = dirname(fileURLToPath(import.meta.url));
const specPath = resolve(__dirname, '../../../../docs/api/openapi.yaml');
const raw = readFileSync(specPath, 'utf-8');
const doc = parse(raw) as Record<string, unknown>;

if (!doc || typeof doc !== 'object') {
  throw new Error('OpenAPI document failed to parse as an object.');
}
if (typeof doc['openapi'] !== 'string' || !doc['openapi'].startsWith('3.1')) {
  throw new Error(`Expected OpenAPI 3.1.x, got ${String(doc['openapi'])}`);
}
const info = doc['info'] as Record<string, unknown> | undefined;
if (!info || typeof info['title'] !== 'string' || typeof info['version'] !== 'string') {
  throw new Error('OpenAPI info.title and info.version are required.');
}
const paths = doc['paths'] as Record<string, unknown> | undefined;
if (!paths || Object.keys(paths).length < 15) {
  throw new Error('OpenAPI paths appear incomplete.');
}

const requiredPaths = [
  '/auth/session',
  '/auth/otp/verify',
  '/auth/otp/resend',
  '/auth/logout',
  '/ingest/alerts',
  '/ingest/deploys',
  '/ingest/events',
  '/services',
  '/topology',
  '/incidents',
  '/incidents/{id}',
  '/incidents/{id}/timeline',
  '/incidents/{id}/reinvestigate',
  '/incidents/{id}/resolve',
  '/actions',
  '/actions/dry-run',
  '/actions/{id}/approve',
  '/actions/{id}/reject',
  '/actions/kill-switch',
  '/chat',
  '/postmortems/{id}',
  '/postmortems/{id}/export',
  '/knowledge/search',
  '/eval/runs',
  '/users',
  '/api-keys',
  '/audit',
];

const missing = requiredPaths.filter((p) => !(p in paths));
if (missing.length > 0) {
  throw new Error(`OpenAPI spec missing required paths: ${missing.join(', ')}`);
}

console.info(`OpenAPI 3.1 spec valid: ${Object.keys(paths).length} paths verified.`);
