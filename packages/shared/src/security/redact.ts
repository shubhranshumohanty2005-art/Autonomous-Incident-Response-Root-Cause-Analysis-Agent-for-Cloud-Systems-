import { createHash } from 'node:crypto';

export interface RedactionRule {
  name: string;
  pattern: RegExp;
  replacement: string;
}

const DEFAULT_REDACTION_RULES: RedactionRule[] = [
  {
    name: 'private_key_block',
    pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    replacement: '[REDACTED:PRIVATE_KEY]',
  },
  {
    name: 'bearer_token',
    pattern: /\b(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi,
    replacement: '$1[REDACTED:TOKEN]',
  },
  {
    name: 'api_key_prefixes',
    pattern: /\b(gsk_[A-Za-z0-9]{16,}|nvapi-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,}|sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{16,}|opsp_[A-Za-z0-9_-]{12,}|AKIA[0-9A-Z]{16})\b/g,
    replacement: '[REDACTED:API_KEY]',
  },
  {
    name: 'jwt_token',
    pattern: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
    replacement: '[REDACTED:JWT]',
  },
  {
    name: 'db_uri_credentials',
    pattern: /(mongodb(?:\+srv)?|postgres(?:ql)?|redis|mysql):\/\/([^:/\s]+):([^@/\s]+)@/gi,
    replacement: '$1://$2:[REDACTED:PASS]@',
  },
  {
    name: 'cookie_or_secret_kv',
    pattern: /((?:password|passwd|secret|token|api[_-]?key|cookie|set-cookie|authorization)\s*[:=]\s*["']?)([^\s"',;}]+)/gi,
    replacement: '$1[REDACTED:SECRET]',
  },
  {
    name: 'email_address',
    pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    replacement: '[REDACTED:EMAIL]',
  },
  {
    name: 'credit_card',
    pattern: /\b(?:\d[ -]*?){13,16}\b/g,
    replacement: '[REDACTED:CARD]',
  },
  {
    name: 'phone_number',
    pattern: /\b(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)[\s.-]?|\d{3}[\s.-])\d{3}[\s.-]\d{4}\b/g,
    replacement: '[REDACTED:PHONE]',
  },
];

export interface RedactionResult {
  text: string;
  redacted: boolean;
  matchedRules: string[];
}

/**
 * Deterministic secret and PII redactor run BEFORE storage, embedding, or LLM egress.
 * Supports optional organization-defined literal/regex patterns.
 */
export function redactSensitiveText(
  input: string,
  customPatterns: ReadonlyArray<string | RegExp> = [],
): RedactionResult {
  let out = input;
  const matched = new Set<string>();

  for (const rule of DEFAULT_REDACTION_RULES) {
    rule.pattern.lastIndex = 0;
    if (rule.pattern.test(out)) {
      matched.add(rule.name);
      rule.pattern.lastIndex = 0;
      out = out.replace(rule.pattern, rule.replacement);
    }
  }

  for (let idx = 0; idx < customPatterns.length; idx += 1) {
    const raw = customPatterns[idx];
    if (!raw) continue;
    try {
      const re =
        typeof raw === 'string'
          ? new RegExp(raw, 'gi')
          : new RegExp(raw.source, raw.flags.includes('g') ? raw.flags : `${raw.flags}g`);
      if (re.test(out)) {
        matched.add(`custom_${idx}`);
        re.lastIndex = 0;
        out = out.replace(re, '[REDACTED:CUSTOM]');
      }
    } catch {
      // Ignore invalid org regex safely without crashing ingestion.
    }
  }

  return { text: out, redacted: matched.size > 0, matchedRules: Array.from(matched) };
}

/** Deeply redact all string values inside a JSON-serializable object or array. */
export function redactObject<T>(
  value: T,
  customPatterns: ReadonlyArray<string | RegExp> = [],
): T {
  if (typeof value === 'string') {
    return redactSensitiveText(value, customPatterns).text as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactObject(item, customPatterns)) as T;
  }
  if (value !== null && typeof value === 'object' && !(value instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const lower = k.toLowerCase();
      if (
        lower === 'password' ||
        lower === 'secret' ||
        lower === 'apikey' ||
        lower === 'api_key' ||
        lower === 'authorization' ||
        lower === 'cookie' ||
        lower === 'totpcode' ||
        lower === 'totpsecret' ||
        lower === 'otp' ||
        lower === 'refreshtoken'
      ) {
        out[k] = '[REDACTED:SECRET]';
      } else {
        out[k] = redactObject(v, customPatterns);
      }
    }
    return out as T;
  }
  return value;
}

/**
 * Cryptographic binding hash tying an approval to the exact org, action type,
 * target service, current version, and intended target version (NIST / PDF p.3, p.15).
 */
export function computeActionBindingHash(input: {
  orgId: string;
  actionType: string;
  targetService: string;
  currentVersion: string;
  targetVersion: string;
  paramsCanonical?: string;
}): string {
  const payload = JSON.stringify({
    orgId: input.orgId,
    actionType: input.actionType,
    targetService: input.targetService,
    currentVersion: input.currentVersion,
    targetVersion: input.targetVersion,
    paramsCanonical: input.paramsCanonical ?? '',
  });
  return createHash('sha256').update(payload).digest('hex');
}

/**
 * Compute tamper-evident SHA-256 hash chain entry for append-only AuditLog records.
 */
export function computeAuditEntryHash(input: {
  prevHash: string;
  orgId: string;
  actorId: string;
  eventType: string;
  resourceType: string;
  resourceId: string;
  outcome: string;
  createdAtIso: string;
  metadata?: Record<string, unknown>;
}): string {
  const canonical = JSON.stringify({
    prevHash: input.prevHash,
    orgId: input.orgId,
    actorId: input.actorId,
    eventType: input.eventType,
    resourceType: input.resourceType,
    resourceId: input.resourceId,
    outcome: input.outcome,
    createdAtIso: input.createdAtIso,
    metadata: input.metadata ?? {},
  });
  return createHash('sha256').update(canonical).digest('hex');
}
