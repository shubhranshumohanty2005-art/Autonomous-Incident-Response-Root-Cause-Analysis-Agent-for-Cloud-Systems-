import { describe, expect, it } from 'vitest';
import {
  computeActionBindingHash,
  computeAuditEntryHash,
  redactObject,
  redactSensitiveText,
} from '../src/security/redact.js';

describe('@opspilot/shared security helpers', () => {
  it('redacts secrets, tokens, emails, DB URIs, and custom org patterns', () => {
    const sample =
      'Bearer my-super-secret-jwt gsk_abcdefghijklmnop1234 mongodb://user:superpass@host:27017/db email=alice@example.com ref=ACME-CUST-9988';
    const res = redactSensitiveText(sample, ['ACME-CUST-\\d+']);
    expect(res.redacted).toBe(true);
    expect(res.text).not.toContain('my-super-secret-jwt');
    expect(res.text).not.toContain('gsk_abcdefghijklmnop1234');
    expect(res.text).not.toContain('superpass');
    expect(res.text).not.toContain('alice@example.com');
    expect(res.text).not.toContain('ACME-CUST-9988');
    expect(res.text).toContain('[REDACTED:CUSTOM]');
  });

  it('deeply redacts sensitive keys inside nested objects', () => {
    const cleaned = redactObject({
      service: 'checkout',
      headers: { authorization: 'Bearer abc', cookie: 'sid=123' },
      totpCode: '654321',
    });
    expect(cleaned.headers.authorization).toBe('[REDACTED:SECRET]');
    expect(cleaned.headers.cookie).toBe('[REDACTED:SECRET]');
    expect(cleaned.totpCode).toBe('[REDACTED:SECRET]');
    expect(cleaned.service).toBe('checkout');
  });

  it('produces deterministic action binding hashes sensitive to org/target/versions', () => {
    const base = {
      orgId: 'org-a',
      actionType: 'rollback',
      targetService: 'checkout',
      currentVersion: 'badsha1',
      targetVersion: 'goodsha1',
    };
    const h1 = computeActionBindingHash(base);
    const h2 = computeActionBindingHash(base);
    const hOrgDiff = computeActionBindingHash({ ...base, orgId: 'org-b' });
    const hVerDiff = computeActionBindingHash({ ...base, currentVersion: 'other' });
    expect(h1).toBe(h2);
    expect(h1).not.toBe(hOrgDiff);
    expect(h1).not.toBe(hVerDiff);
  });

  it('chains audit entry hashes deterministically', () => {
    const e1 = computeAuditEntryHash({
      prevHash: 'GENESIS',
      orgId: 'org-a',
      actorId: 'u1',
      eventType: 'auth.login',
      resourceType: 'session',
      resourceId: 's1',
      outcome: 'succeeded',
      createdAtIso: '2026-12-23T15:00:00.000Z',
    });
    const e2 = computeAuditEntryHash({
      prevHash: e1,
      orgId: 'org-a',
      actorId: 'u1',
      eventType: 'action.approved',
      resourceType: 'action',
      resourceId: 'a1',
      outcome: 'allowed',
      createdAtIso: '2026-12-23T15:01:00.000Z',
    });
    expect(e1).toHaveLength(64);
    expect(e2).toHaveLength(64);
    expect(e1).not.toBe(e2);
  });
});
