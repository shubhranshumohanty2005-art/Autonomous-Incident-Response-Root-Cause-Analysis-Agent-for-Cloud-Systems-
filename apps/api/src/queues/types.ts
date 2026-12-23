export const QUEUE_NAMES = {
  ALERTS: 'alerts',
  INVESTIGATIONS: 'investigations',
  REMEDIATIONS: 'remediations',
  DLQ: 'dlq',
} as const;

export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];

export interface AlertJobPayload {
  kind: 'alert' | 'deploy' | 'event';
  source: string;
  idempotencyKey?: string;
  recordId: string;
  service: string;
  receivedAt: string;
}

export interface InvestigationJobPayload {
  incidentId: string;
  requestedBy: string;
  reason?: string;
  triggeredAt: string;
}

export interface RemediationJobPayload {
  actionId: string;
  incidentId: string;
  approvedBy: string;
  type: 'restart' | 'rollback' | 'scale' | 'feature_flag';
  params: Record<string, unknown>;
  approvedAt: string;
}

export interface DeadLetterJobPayload {
  sourceQueue: Exclude<QueueName, 'dlq'>;
  originalJobId: string;
  originalName: string;
  payload: unknown;
  attemptsMade: number;
  errorMessage: string;
  failedAt: string;
}

export interface EnqueuedJob {
  id: string;
  queue: QueueName;
  name: string;
}
