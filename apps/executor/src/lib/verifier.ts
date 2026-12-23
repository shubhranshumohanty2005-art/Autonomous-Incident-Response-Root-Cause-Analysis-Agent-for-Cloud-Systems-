import type { ExecutorEnv } from '../config/env.js';

export interface RecoveryCheckResult {
  recovered: boolean;
  summary: string;
}

/** Verifies service recovery via Prometheus health/metric query callback after remediation. */
export interface RecoveryVerifier {
  verifyRecovery(service: string): Promise<RecoveryCheckResult>;
}

export class PrometheusRecoveryVerifier implements RecoveryVerifier {
  constructor(private readonly env: Pick<ExecutorEnv, 'PROMETHEUS_URL' | 'REQUEST_TIMEOUT_MS'>) {}

  public async verifyRecovery(service: string): Promise<RecoveryCheckResult> {
    if (!/^[a-z0-9-]+$/.test(service)) {
      return { recovered: false, summary: 'Invalid service identifier for recovery verification' };
    }

    const baseUrl = this.env.PROMETHEUS_URL.replace(/\/$/, '');
    const query = encodeURIComponent(`up{service="${service}"}`);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.env.REQUEST_TIMEOUT_MS);

    try {
      const response = await fetch(`${baseUrl}/api/v1/query?query=${query}`, {
        method: 'GET',
        signal: controller.signal,
      });
      if (!response.ok) {
        return {
          recovered: false,
          summary: `Prometheus verification returned HTTP ${response.status}`,
        };
      }
      const data = (await response.json()) as {
        status?: string;
        data?: { result?: Array<{ value?: [number, string] }> };
      };
      const samples = data.data?.result ?? [];
      if (samples.length === 0) {
        return {
          recovered: false,
          summary: `No Prometheus health metric found for service "${service}"`,
        };
      }
      const allUp = samples.every((s) => s.value?.[1] === '1');
      return {
        recovered: allUp,
        summary: allUp
          ? `Prometheus confirmed service "${service}" is up (all ${samples.length} target(s) healthy)`
          : `Service "${service}" did not report full recovery in Prometheus`,
      };
    } catch (err) {
      return {
        recovered: false,
        summary: `Prometheus verification failed: ${err instanceof Error ? err.message : 'unreachable'}`,
      };
    } finally {
      clearTimeout(timeout);
    }
  }
}
