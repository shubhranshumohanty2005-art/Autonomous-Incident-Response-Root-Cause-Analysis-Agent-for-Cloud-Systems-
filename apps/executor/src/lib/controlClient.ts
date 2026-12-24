import type { ActionType } from '@opspilot/shared';
import { resolveControlBaseUrl, type ExecutorEnv } from '../config/env.js';

export interface ControlActionRequest {
  actionType: ActionType;
  targetService: string;
  params: Record<string, unknown>;
  targetVersion: string;
}

export interface ControlActionResult {
  ok: boolean;
  summary: string;
  reasonCode?: string;
}

/**
 * Runtime control boundary interface.
 * Strictly allow-listed (`restart`, `rollback`, `scale`, `feature_flag`) — NO shell/exec!
 */
export interface ControlClient {
  getCurrentVersion(service: string, actionType?: ActionType): Promise<string | null>;
  executeAllowListed(req: ControlActionRequest): Promise<ControlActionResult>;
}

const CONTROL_PATH_MAP: Record<ActionType, string> = {
  restart: '/_control/restart',
  rollback: '/_control/rollback',
  scale: '/_control/scale',
  feature_flag: '/_control/feature-flag',
};

export class HttpDemoControlClient implements ControlClient {
  constructor(private readonly env: ExecutorEnv) {}

  private buildHeaders(): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      ...(this.env.DEMO_CONTROL_TOKEN
        ? {
            'X-Demo-Control-Token': this.env.DEMO_CONTROL_TOKEN,
          }
        : {}),
    };
  }

  public async getCurrentVersion(service: string, actionType?: ActionType): Promise<string | null> {
    const baseUrl = resolveControlBaseUrl(this.env, service);
    if (!baseUrl) return null;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.env.REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(`${baseUrl}/_control/status`, {
        method: 'GET',
        headers: this.buildHeaders(),
        signal: controller.signal,
      });
      if (!response.ok) return null;
      const body = (await response.json()) as {
        commitSha?: string;
        version?: string;
        currentSha?: string;
        replicas?: number;
        state?: string;
      };
      if (actionType === 'scale') {
        return typeof body.replicas === 'number' && Number.isFinite(body.replicas)
          ? `replicas:${body.replicas}`
          : null;
      }
      return body.commitSha ?? body.version ?? body.currentSha ?? body.state ?? null;
    } catch {
      return null;
    } finally {
      clearTimeout(timeout);
    }
  }

  public async executeAllowListed(req: ControlActionRequest): Promise<ControlActionResult> {
    const baseUrl = resolveControlBaseUrl(this.env, req.targetService);
    if (!baseUrl) {
      return {
        ok: false,
        summary: `Target service "${req.targetService}" is not in the executor allow-list`,
        reasonCode: 'SERVICE_NOT_ALLOWLISTED',
      };
    }

    const controlPath = CONTROL_PATH_MAP[req.actionType];
    if (!controlPath) {
      return {
        ok: false,
        summary: `Action type "${String(req.actionType)}" is not allow-listed`,
        reasonCode: 'ACTION_NOT_ALLOWLISTED',
      };
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.env.REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(`${baseUrl}${controlPath}`, {
        method: 'POST',
        headers: this.buildHeaders(),
        body: JSON.stringify({
          ...req.params,
          service: req.targetService,
          targetVersion: req.targetVersion,
          params: req.params,
        }),
        signal: controller.signal,
      });

      const body = (await response.json().catch(() => ({}))) as { message?: string; summary?: string };
      if (!response.ok) {
        return {
          ok: false,
          summary: body.summary ?? body.message ?? `Control endpoint returned HTTP ${response.status}`,
          reasonCode: `CONTROL_HTTP_${response.status}`,
        };
      }

      return {
        ok: true,
        summary: body.summary ?? body.message ?? `Executed ${req.actionType} on ${req.targetService}`,
      };
    } catch (err) {
      return {
        ok: false,
        summary: `Control endpoint error: ${err instanceof Error ? err.message : 'unreachable'}`,
        reasonCode: 'CONTROL_UNREACHABLE',
      };
    } finally {
      clearTimeout(timeout);
    }
  }
}
