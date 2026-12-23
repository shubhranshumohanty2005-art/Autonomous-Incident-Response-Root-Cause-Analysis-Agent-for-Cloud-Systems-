import type { Role } from '@opspilot/shared';
import type { Logger } from 'pino';
import { AuditLogModel } from './model.js';

export interface AuditEventInput {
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

export async function recordAudit(entry: AuditEventInput, logger?: Logger): Promise<void> {
  try {
    await AuditLogModel.create({
      actorId: entry.actorId,
      actorRole: entry.actorRole,
      eventType: entry.eventType,
      resourceType: entry.resourceType,
      resourceId: entry.resourceId,
      outcome: entry.outcome,
      ip: entry.ip,
      requestId: entry.requestId,
      metadata: entry.metadata ?? {},
      createdAt: new Date(),
    });
  } catch (err) {
    logger?.error({ err, eventType: entry.eventType }, 'Failed to persist append-only audit log');
  }
}
