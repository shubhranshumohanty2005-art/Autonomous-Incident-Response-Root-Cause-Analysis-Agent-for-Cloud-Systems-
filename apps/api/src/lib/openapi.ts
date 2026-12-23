import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';

export function loadOpenApiDocument(): Record<string, unknown> {
  const currentDir = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolve(currentDir, '../../../../../docs/api/openapi.yaml'),
    resolve(process.cwd(), 'docs/api/openapi.yaml'),
    resolve(process.cwd(), '../../docs/api/openapi.yaml'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      const raw = readFileSync(candidate, 'utf8');
      return parseYaml(raw) as Record<string, unknown>;
    }
  }
  throw new Error(`Unable to locate docs/api/openapi.yaml (checked: ${candidates.join(', ')})`);
}
