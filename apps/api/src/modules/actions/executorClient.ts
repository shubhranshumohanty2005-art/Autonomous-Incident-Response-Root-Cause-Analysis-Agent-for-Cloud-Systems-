import type { ActionType } from '@opspilot/shared';
import type { Logger } from 'pino';
import type { AppEnv } from '../../config/env.js';

export interface ExecutorRequestPayload {
  orgId: string;
  actionId: string;
  incidentId: string;
  actionType: ActionType;
  targetService: string;
  params: Record<string, unknown>;
  currentVersion: string;
  targetVersion: string;
  actionHash: string;
  idempotencyKey: string;
  approvalStatus: 'approved';
  approvedBy: string;
  expiresAt: string;
}

export interface ExecutorResponsePayload {
  status: 'verified' | 'unrecovered' | 'failed' | 'cancelled' | 'deduplicated';
  summary: string;
  executedAt?: string;
  verifiedAt?: string;
  deduplicated?: boolean;
  reasonCode?: string;
}

/**
 * Isolated boundary interface between `apps/api` and `apps/executor`.
 * The API NEVER calls demo `/_control/*` endpoints directly!
 */
export interface ExecutorClient {
  execute(payload: ExecutorRequestPayload): Promise<ExecutorResponsePayload>;
}

export class HttpExecutorClient implements ExecutorClient {
  constructor(
    private readonly env: Pick<AppEnv, 'EXECUTOR_SERVICE_URL' | 'EXECUTOR_SERVICE_TOKEN'>,
    private readonly logger?: Logger,
  ) {}

  public async execute(payload: ExecutorRequestPayload): Promise<ExecutorResponsePayload> {
    if (!this.env.EXECUTOR_SERVICE_TOKEN) {
      this.logger?.error('EXECUTOR_SERVICE_TOKEN is not configured; refusing to call executor');
      return {
        status: 'failed',
        summary: 'Executor service token is not configured on the API server.',
        reasonCode: 'EXECUTOR_UNCONFIGURED',
      };
    }

    const endpoint = `${this.env.EXECUTOR_SERVICE_URL.replace(/\/$/, '')}/execute`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.env.EXECUTOR_SERVICE_TOKEN}`,
          'Idempotency-Key': payload.idempotencyKey,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      const body = (await response.json().catch(() => ({}))) as Partial<ExecutorResponsePayload> & {
        error?: { message?: string; code?: string };
      };

      if (!response.ok) {
        return {
          status: response.status === 409 ? 'cancelled' : 'failed',
          summary: body.summary ?? body.error?.message ?? `Executor returned HTTP ${response.status}`,
          reasonCode: body.reasonCode ?? body.error?.code ?? `HTTP_${response.status}`,
        };
      }

      return {
        status: body.status ?? 'verified',
        summary: body.summary ?? 'Executed via isolated executor service',
        executedAt: body.executedAt,
        verifiedAt: body.verifiedAt,
        deduplicated: Boolean(body.deduplicated),
        reasonCode: body.reasonCode,
      };
    } catch (err) {
      this.logger?.warn({ err, endpoint, actionId: payload.actionId }, 'Executor request failed');
      return {
        status: 'failed',
        summary: 'Executor service unavailable or timed out.',
        reasonCode: 'EXECUTOR_UNREACHABLE',
      };
    } finally {
      clearTimeout(timeout);
    }
  }
}
