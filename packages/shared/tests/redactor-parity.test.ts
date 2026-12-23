import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { redactObject, redactSensitiveText } from '../src/security/redact.js';

interface TextFixture {
  name: string;
  input: string;
  customPatterns: string[];
  expectedOutput: string;
  expectedRules: string[];
}

interface ObjectFixture {
  name: string;
  input: Record<string, unknown>;
  customPatterns: string[];
  expectedOutput: Record<string, unknown>;
}

interface RedactorFixtureFile {
  textCases: TextFixture[];
  objectCases: ObjectFixture[];
}

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixturePath = resolve(__dirname, '../fixtures/redactor-cases.json');
const fixtures = JSON.parse(readFileSync(fixturePath, 'utf-8')) as RedactorFixtureFile;

describe('redactor shared JSON fixture parity (TS)', () => {
  for (const tc of fixtures.textCases) {
    it(`text case: ${tc.name}`, () => {
      const result = redactSensitiveText(tc.input, tc.customPatterns);
      expect(result.text).toBe(tc.expectedOutput);
      expect(result.matchedRules).toEqual(tc.expectedRules);
      expect(result.redacted).toBe(tc.expectedRules.length > 0);
    });
  }

  for (const oc of fixtures.objectCases) {
    it(`object case: ${oc.name}`, () => {
      expect(redactObject(oc.input, oc.customPatterns)).toEqual(oc.expectedOutput);
    });
  }
});
