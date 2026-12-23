import { redactObject, redactSensitiveText } from '@opspilot/shared';
import { trusted } from 'mongoose';
import { OrganizationModel } from '../modules/organizations/model.js';

/**
 * Validates that a user-supplied custom redaction pattern compiles cleanly
 * and is bounded against catastrophic backtracking heuristics.
 */
export function validateCustomRedactionPattern(pattern: string): { ok: true } | { ok: false; reason: string } {
  if (!pattern || pattern.length > 256) {
    return { ok: false, reason: 'Pattern must be between 1 and 256 characters' };
  }
  // Reject obvious nested quantifier ReDoS shapes like (a+)+ or (.*)*
  if (/\([^)]*[+*][^)]*\)[+*]/.test(pattern)) {
    return { ok: false, reason: 'Pattern contains potentially unsafe nested quantifiers' };
  }
  try {
    new RegExp(pattern, 'gi');
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : 'Invalid regular expression' };
  }
}

/** Loads an organization's custom redaction patterns safely (never throws if org missing). */
export async function getOrgRedactionPatterns(orgId: string): Promise<string[]> {
  if (!orgId) return [];
  try {
    const org = await OrganizationModel.findOne(
      trusted({
        $or: [{ slug: orgId }, ...(orgId.match(/^[a-f0-9]{24}$/i) ? [{ _id: orgId }] : [])],
      }),
    )
      .select({ customRedactionPatterns: 1 })
      .lean();
    return Array.isArray(org?.customRedactionPatterns) ? org.customRedactionPatterns : [];
  } catch {
    return [];
  }
}

/** Redacts secrets and PII in text using default + org-specific patterns BEFORE DB/log storage. */
export function redactTextSync(input: string, customPatterns: ReadonlyArray<string> = []): string {
  return redactSensitiveText(input, customPatterns).text;
}

/** Deeply redacts secrets and PII in any JSON-like structure using default + org-specific patterns. */
export function redactDataSync<T>(value: T, customPatterns: ReadonlyArray<string> = []): T {
  return redactObject(value, customPatterns);
}

/** Async helper that loads org custom redaction patterns before redacting an object. */
export async function redactDataForOrg<T>(orgId: string, value: T): Promise<T> {
  const patterns = await getOrgRedactionPatterns(orgId);
  return redactObject(value, patterns);
}

/** Async helper that loads org custom redaction patterns before redacting text. */
export async function redactTextForOrg(orgId: string, text: string): Promise<string> {
  const patterns = await getOrgRedactionPatterns(orgId);
  return redactSensitiveText(text, patterns).text;
}

/**
 * Sanitizes untrusted text embedded into exported Markdown documents so logs,
 * alert titles, or user input cannot inject raw HTML/scripts or break table cells.
 */
export function sanitizeMarkdownText(input: string, options: { singleLine?: boolean } = {}): string {
  let out = redactSensitiveText(input).text;
  // Strip raw HTML tags/angle brackets that could execute in Markdown renderers
  out = out.replace(/</g, '&lt;').replace(/>/g, '&gt;');
  // Neutralize javascript: and data: markdown links
  out = out.replace(/\[([^\]]*)\]\(\s*(?:javascript|vbscript|data):[^)]*\)/gi, '[$1](#blocked-url)');
  if (options.singleLine) {
    out = out.replace(/[\r\n]+/g, ' ').replace(/\|/g, '\\|');
  }
  return out;
}
