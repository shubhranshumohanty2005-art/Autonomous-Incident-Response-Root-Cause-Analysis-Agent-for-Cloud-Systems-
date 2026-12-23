import { Queue, type JobsOptions } from 'bullmq';
import type { Logger } from 'pino';
import {
  QUEUE_NAMES,
  type AlertJobPayload,
  type DeadLetterJobPayload,
  type EnqueuedJob,
  type InvestigationJobPayload,
  type QueueName,
  type RemediationJobPayload,
} from './types.js';

export const DEFAULT_JOB_OPTIONS: JobsOptions = {
  attempts: 3,
  backoff: {
    type: 'exponential',
    delay: 1_000,
  },
  removeOnComplete: { age: 86_400, count: 1_000 },
  removeOnFail: { age: 604_800, count: 5_000 },
};

export interface QueueManager {
  enqueueAlert(payload: AlertJobPayload, jobId?: string): Promise<EnqueuedJob>;
  enqueueInvestigation(payload: InvestigationJobPayload): Promise<EnqueuedJob>;
  enqueueRemediation(payload: RemediationJobPayload): Promise<EnqueuedJob>;
  routeToDlq(entry: DeadLetterJobPayload): Promise<EnqueuedJob>;
  close(): Promise<void>;
}

export interface JobProcessorOptions<T> {
  queueName: Exclude<QueueName, 'dlq'>;
  maxAttempts: number;
  processor: (payload: T) => Promise<void>;
  dlq: Pick<QueueManager, 'routeToDlq'>;
  logger?: Logger;
}

/**
 * Executes a job with bounded attempts and routes permanently failing jobs to the DLQ.
 * Shared by live BullMQ workers and unit tests verifying retry -> DLQ semantics.
 */
export async function executeWithDlqFallback<T>(
  jobId: string,
  jobName: string,
  payload: T,
  attemptsMadeSoFar: number,
  options: JobProcessorOptions<T>,
): Promise<{ status: 'completed' | 'retry' | 'dlq'; attemptsMade: number; errorMessage?: string }> {
  const attemptsMade = attemptsMadeSoFar + 1;
  try {
    await options.processor(payload);
    return { status: 'completed', attemptsMade };
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    if (attemptsMade >= options.maxAttempts) {
      await options.dlq.routeToDlq({
        sourceQueue: options.queueName,
        originalJobId: jobId,
        originalName: jobName,
        payload,
        attemptsMade,
        errorMessage,
        failedAt: new Date().toISOString(),
      });
      options.logger?.error(
        { queue: options.queueName, jobId, attemptsMade, errorMessage },
        'Job exhausted retries and routed to DLQ',
      );
      return { status: 'dlq', attemptsMade, errorMessage };
    }
    options.logger?.warn(
      { queue: options.queueName, jobId, attemptsMade, errorMessage },
      'Job failed; scheduled for retry',
    );
    return { status: 'retry', attemptsMade, errorMessage };
  }
}

export class BullMqQueueManager implements QueueManager {
  public readonly alerts: Queue<AlertJobPayload>;
  public readonly investigations: Queue<InvestigationJobPayload>;
  public readonly remediations: Queue<RemediationJobPayload>;
  public readonly dlq: Queue<DeadLetterJobPayload>;

  constructor(redisUrl: string) {
    const connection = { url: redisUrl, maxRetriesPerRequest: null as null };
    this.alerts = new Queue<AlertJobPayload>(QUEUE_NAMES.ALERTS, {
      connection,
      defaultJobOptions: DEFAULT_JOB_OPTIONS,
    });
    this.investigations = new Queue<InvestigationJobPayload>(QUEUE_NAMES.INVESTIGATIONS, {
      connection,
      defaultJobOptions: DEFAULT_JOB_OPTIONS,
    });
    this.remediations = new Queue<RemediationJobPayload>(QUEUE_NAMES.REMEDIATIONS, {
      connection,
      defaultJobOptions: { ...DEFAULT_JOB_OPTIONS, attempts: 2 },
    });
    this.dlq = new Queue<DeadLetterJobPayload>(QUEUE_NAMES.DLQ, {
      connection,
      defaultJobOptions: {
        attempts: 1,
        removeOnComplete: false,
        removeOnFail: false,
      },
    });
  }

  public async enqueueAlert(payload: AlertJobPayload, jobId?: string): Promise<EnqueuedJob> {
    const job = await this.alerts.add(payload.kind, payload, jobId ? { jobId } : undefined);
    return { id: String(job.id ?? ''), queue: QUEUE_NAMES.ALERTS, name: payload.kind };
  }

  public async enqueueInvestigation(payload: InvestigationJobPayload): Promise<EnqueuedJob> {
    const job = await this.investigations.add('investigate', payload);
    return { id: String(job.id ?? ''), queue: QUEUE_NAMES.INVESTIGATIONS, name: 'investigate' };
  }

  public async enqueueRemediation(payload: RemediationJobPayload): Promise<EnqueuedJob> {
    const job = await this.remediations.add(payload.type, payload, {
      jobId: `remediation-${payload.actionId}`,
    });
    return { id: String(job.id ?? ''), queue: QUEUE_NAMES.REMEDIATIONS, name: payload.type };
  }

  public async routeToDlq(entry: DeadLetterJobPayload): Promise<EnqueuedJob> {
    const name = `${entry.sourceQueue}.dead_letter`;
    const job = await this.dlq.add(name, entry);
    return { id: String(job.id ?? ''), queue: QUEUE_NAMES.DLQ, name };
  }

  public async close(): Promise<void> {
    await Promise.all([
      this.alerts.close(),
      this.investigations.close(),
      this.remediations.close(),
      this.dlq.close(),
    ]);
  }
}

export * from './types.js';
