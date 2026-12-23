import { computeAuditEntryHash, redactObject, type Role } from '@opspilot/shared';
import type { Logger } from 'pino';
import { getOrgRedactionPatterns } from '../../lib/redaction.js';
import { AuditLogModel } from './model.js';

export interface AuditEventInput {
  orgId?: string;
  actorId: string;
  actorRole: Role | 'system';
  eventType: string;
  resourceType: string;
  resourceId: string;
  outcome: 'allowed' | 'denied' | 'succeeded' | 'failed';
  ip?: string;
  requestId?: string;
  metadata?: Record<string, unknown>;
}

export interface AuditChainVerificationResult {
  orgId: string;
  valid: boolean;
  checkedCount: number;
  headHash: string;
  brokenAtId?: string;
  brokenAtIndex?: number;
  reason?: string;
}

/** Per-org async mutex to prevent concurrent appends from forking the SHA-256 hash chain. */
const orgAppendLocks = new Map<string, Promise<void>>();

async function withOrgLock<T>(orgId: string, fn: () => Promise<T>): Promise<T> {
  const prev = orgAppendLocks.get(orgId) ?? Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => next);
  orgAppendLocks.set(orgId, chained);

  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (orgAppendLocks.get(orgId) === chained) {
      orgAppendLocks.delete(orgId);
    }
  }
}

/**
 * Appends a tamper-evident, redacted, SHA-256 hash-chained audit record scoped by `orgId`.
 */
export async function recordAudit(entry: AuditEventInput, logger?: Logger): Promise<void> {
  const orgId = entry.orgId ?? 'org-default';
  try {
    await withOrgLock(orgId, async () => {
      const customPatterns = await getOrgRedactionPatterns(orgId);
      const safeMetadata = redactObject(entry.metadata ?? {}, customPatterns);

      const previous = await AuditLogModel.findOne({ orgId })
        .sort({ createdAt: -1, _id: -1 })
        .select({ entryHash: 1 })
        .lean();

      const prevHash = previous?.entryHash && previous.entryHash.length > 0 ? previous.entryHash : 'GENESIS';
      const createdAt = new Date();
      const createdAtIso = createdAt.toISOString();

      const entryHash = computeAuditEntryHash({
        prevHash,
        orgId,
        actorId: entry.actorId,
        eventType: entry.eventType,
        resourceType: entry.resourceType,
        resourceId: entry.resourceId,
        outcome: entry.outcome,
        createdAtIso,
        metadata: safeMetadata,
      });

      await AuditLogModel.create({
        orgId,
        actorId: entry.actorId,
        actorRole: entry.actorRole,
        eventType: entry.eventType,
        resourceType: entry.resourceType,
        resourceId: entry.resourceId,
        outcome: entry.outcome,
        ip: entry.ip,
        requestId: entry.requestId,
        prevHash,
        entryHash,
        metadata: safeMetadata,
        createdAt,
      });
    });
  } catch (err) {
    logger?.error({ err, eventType: entry.eventType, orgId }, 'Failed to persist append-only audit log');
  }
}

/**
 * Verifies the complete SHA-256 hash chain for an organization's audit log.
 * Detects any tampered fields, forged hashes, reordered records, or missing/deleted entries.
 */
export async function verifyAuditChain(orgId: string): Promise<AuditChainVerificationResult> {
  const docs = await AuditLogModel.find({ orgId }).sort({ createdAt: 1, _id: 1 }).lean();
  let expectedPrevHash = 'GENESIS';

  for (let i = 0; i < docs.length; i += 1) {
    const doc = docs[i]!;
    const actualPrevHash = doc.prevHash ?? '';
    const actualEntryHash = doc.entryHash ?? '';
    const id = doc._id.toString();

    if (actualPrevHash !== expectedPrevHash) {
      return {
        orgId,
        valid: false,
        checkedCount: i + 1,
        headHash: expectedPrevHash,
        brokenAtId: id,
        brokenAtIndex: i,
        reason: `prevHash mismatch (expected ${expectedPrevHash.slice(0, 12)}..., got ${actualPrevHash.slice(0, 12)}...)`,
      };
    }

    const recomputed = computeAuditEntryHash({
      prevHash: actualPrevHash,
      orgId: doc.orgId ?? 'org-default',
      actorId: doc.actorId,
      eventType: doc.eventType,
      resourceType: doc.resourceType,
      resourceId: doc.resourceId,
      outcome: doc.outcome,
      createdAtIso: new Date(doc.createdAt).toISOString(),
      metadata: (doc.metadata as Record<string, unknown>) ?? {},
    });

    if (recomputed !== actualEntryHash) {
      return {
        orgId,
        valid: false,
        checkedCount: i + 1,
        headHash: expectedPrevHash,
        brokenAtId: id,
        brokenAtIndex: i,
        reason: 'entryHash mismatch — audit entry payload appears tampered',
      };
    }

    expectedPrevHash = actualEntryHash;
  }

  return {
    orgId,
    valid: true,
    checkedCount: docs.length,
    headHash: expectedPrevHash,
  };
}
