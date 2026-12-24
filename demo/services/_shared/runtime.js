import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { Worker } from 'node:worker_threads';
import { context, propagation, SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import { SeverityNumber } from '@opentelemetry/api-logs';
import { OTLPLogExporter } from '@opentelemetry/exporter-logs-otlp-http';
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-http';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { BatchLogRecordProcessor, LoggerProvider } from '@opentelemetry/sdk-logs';
import { MeterProvider, PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics';
import { BatchSpanProcessor } from '@opentelemetry/sdk-trace-base';
import { NodeTracerProvider } from '@opentelemetry/sdk-trace-node';
import {
  ATTR_SERVICE_NAME,
  ATTR_SERVICE_VERSION,
} from '@opentelemetry/semantic-conventions';

const LATENCY_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 0.75, 1.0, 2.0, 5.0];
const ALLOWED_CHAOS_MODES = new Set([
  'cpu_spike',
  'memory_leak',
  'bad_deploy',
  'db_slowdown',
  'error_rate',
  'latency',
  'none',
]);

const SEVERITY_MAP = {
  debug: SeverityNumber.DEBUG,
  info: SeverityNumber.INFO,
  warn: SeverityNumber.WARN,
  error: SeverityNumber.ERROR,
};

function readContainerMemoryBytes() {
  try {
    const raw = fs.readFileSync('/sys/fs/cgroup/memory.current', 'utf8').trim();
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  } catch {
    // Fallback outside Linux cgroup v2 containers.
  }
  return process.memoryUsage().rss;
}

function escapeLabel(value) {
  return String(value).replaceAll('\\', '\\\\').replaceAll('\n', '\\n').replaceAll('"', '\\"');
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 64 * 1024) {
        reject(new Error('payload_too_large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('invalid_json'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(body),
  });
  res.end(body);
}

function verifyControlToken(req, expectedToken) {
  if (!expectedToken) {
    return true;
  }
  const provided = req.headers['x-demo-control-token'];
  if (typeof provided !== 'string' || provided.length === 0) {
    return false;
  }
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expectedToken, 'utf8');
  if (a.length !== b.length) {
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

class Histogram {
  constructor(buckets) {
    this.buckets = buckets;
    this.series = new Map();
  }

  observe(keyObj, valueSeconds) {
    const key = JSON.stringify(keyObj);
    let entry = this.series.get(key);
    if (!entry) {
      entry = {
        labels: keyObj,
        counts: new Array(this.buckets.length).fill(0),
        count: 0,
        sum: 0,
      };
      this.series.set(key, entry);
    }
    for (let i = 0; i < this.buckets.length; i += 1) {
      const bound = this.buckets[i];
      if (bound !== undefined && valueSeconds <= bound) {
        entry.counts[i] += 1;
      }
    }
    entry.count += 1;
    entry.sum += valueSeconds;
  }

  render(name, help) {
    const lines = [`# HELP ${name} ${help}`, `# TYPE ${name} histogram`];
    for (const entry of this.series.values()) {
      const baseLabels = Object.entries(entry.labels)
        .map(([k, v]) => `${k}="${escapeLabel(v)}"`)
        .join(',');
      const prefix = baseLabels ? `${baseLabels},` : '';
      for (let i = 0; i < this.buckets.length; i += 1) {
        lines.push(`${name}_bucket{${prefix}le="${this.buckets[i]}"} ${entry.counts[i]}`);
      }
      lines.push(`${name}_bucket{${prefix}le="+Inf"} ${entry.count}`);
      lines.push(`${name}_sum{${baseLabels}} ${entry.sum.toFixed(6)}`);
      lines.push(`${name}_count{${baseLabels}} ${entry.count}`);
    }
    return lines;
  }
}

export function createDemoService(options) {
  const {
    name,
    port,
    defaultVersion = 'v1.4.1',
    defaultCommitSha = '1a2b3c4d5e6f',
    defaultFeatureFlags = {},
    defaultUpstreamTimeoutMs = 1500,
    routes,
  } = options;

  const env = process.env.NODE_ENV || 'production';
  const otlpEndpoint = (
    process.env.OTEL_EXPORTER_OTLP_ENDPOINT || 'http://otel-collector:4318'
  ).replace(/\/+$/, '');
  const controlToken = process.env.DEMO_CONTROL_TOKEN || '';

  const state = {
    service: name,
    baselineVersion: defaultVersion,
    baselineCommitSha: defaultCommitSha,
    version: defaultVersion,
    previousVersion: null,
    commitSha: defaultCommitSha,
    previousSha: null,
    replicas: Number(process.env.INITIAL_REPLICAS || 1),
    featureFlags: { ...defaultFeatureFlags },
    baselineUpstreamTimeoutMs: defaultUpstreamTimeoutMs,
    upstreamTimeoutMs: defaultUpstreamTimeoutMs,
    ready: true,
    startedAt: new Date().toISOString(),
    lastRestartAt: null,
    restartCount: 0,
    rollbackCount: 0,
    activeChaos: {
      cpu_spike: null,
      memory_leak: null,
      bad_deploy: null,
      db_slowdown: null,
      error_rate: null,
      latency: null,
    },
  };

  // --- Chaos runtime handles ---
  let cpuWorker = null;
  let cpuTimer = null;
  let memoryTimer = null;
  let memoryAutoStopTimer = null;
  let dbAutoStopTimer = null;
  let errorAutoStopTimer = null;
  let latencyAutoStopTimer = null;
  const leakChunks = [];

  // --- Prometheus in-memory registry ---
  const requestCounts = new Map();
  const upstreamTimeouts = new Map();
  const requestDuration = new Histogram(LATENCY_BUCKETS);
  const dbQueryDuration = new Histogram(LATENCY_BUCKETS);

  function incCounter(map, labelsObj, delta = 1) {
    const key = JSON.stringify(labelsObj);
    const prev = map.get(key);
    if (prev) {
      prev.value += delta;
    } else {
      map.set(key, { labels: labelsObj, value: delta });
    }
  }

  // --- OpenTelemetry SDK setup (traces, metrics, logs over OTLP/HTTP) ---
  const resource = resourceFromAttributes({
    [ATTR_SERVICE_NAME]: name,
    [ATTR_SERVICE_VERSION]: state.version,
    'deployment.environment': env,
    'service.commit_sha': state.commitSha,
  });

  const traceProvider = new NodeTracerProvider({
    resource,
    spanProcessors: [
      new BatchSpanProcessor(
        new OTLPTraceExporter({
          url: `${otlpEndpoint}/v1/traces`,
          timeoutMillis: 5000,
        }),
        { scheduledDelayMillis: 1500, maxExportBatchSize: 128 },
      ),
    ],
  });
  traceProvider.register();
  const tracer = trace.getTracer(`opspilot-demo-${name}`, state.version);

  const metricReader = new PeriodicExportingMetricReader({
    exporter: new OTLPMetricExporter({
      url: `${otlpEndpoint}/v1/metrics`,
      timeoutMillis: 5000,
    }),
    exportIntervalMillis: 10000,
  });
  const meterProvider = new MeterProvider({
    resource,
    readers: [metricReader],
  });
  const meter = meterProvider.getMeter(`opspilot-demo-${name}`, state.version);

  const otelReqCounter = meter.createCounter('demo_http_requests_total', {
    description: 'Total HTTP requests handled by demo service',
  });
  const otelReqDuration = meter.createHistogram('demo_http_request_duration_ms', {
    description: 'HTTP request latency in milliseconds',
    unit: 'ms',
  });
  const otelUpstreamTimeoutCounter = meter.createCounter('demo_upstream_timeouts_total', {
    description: 'Upstream HTTP timeout occurrences',
  });
  const otelMemGauge = meter.createObservableGauge('demo_memory_rss_bytes', {
    description: 'Resident memory size in bytes',
    unit: 'By',
  });
  otelMemGauge.addCallback((obs) => {
    obs.observe(process.memoryUsage().rss, { service: name });
  });
  const otelCpuGauge = meter.createObservableGauge('demo_cpu_seconds_total', {
    description: 'Cumulative CPU time in seconds',
    unit: 's',
  });
  otelCpuGauge.addCallback((obs) => {
    const usage = process.cpuUsage();
    obs.observe((usage.user + usage.system) / 1e6, { service: name });
  });

  const loggerProvider = new LoggerProvider({
    resource,
    processors: [
      new BatchLogRecordProcessor(
        new OTLPLogExporter({
          url: `${otlpEndpoint}/v1/logs`,
          timeoutMillis: 5000,
        }),
        { scheduledDelayMillis: 1500, maxExportBatchSize: 128 },
      ),
    ],
  });
  const otelLogger = loggerProvider.getLogger(`opspilot-demo-${name}`, state.version);

  function log(level, event, msg, fields = {}) {
    const activeSpan = trace.getActiveSpan();
    const spanCtx = activeSpan?.spanContext();
    const traceId = spanCtx?.traceId || '';
    const spanId = spanCtx?.spanId || '';
    const record = {
      timestamp: new Date().toISOString(),
      level,
      service: name,
      version: state.version,
      commit_sha: state.commitSha,
      trace_id: traceId,
      span_id: spanId,
      event,
      msg,
      ...fields,
    };
    process.stdout.write(`${JSON.stringify(record)}\n`);

    try {
      otelLogger.emit({
        severityNumber: SEVERITY_MAP[level] || SeverityNumber.INFO,
        severityText: level.toUpperCase(),
        body: JSON.stringify(record),
        attributes: {
          service: name,
          event,
          trace_id: traceId,
          span_id: spanId,
          commit_sha: state.commitSha,
          version: state.version,
        },
        context: context.active(),
      });
    } catch {
      // Never allow telemetry export issues to break service requests.
    }
  }

  // --- Chaos helpers ---
  function stopCpuSpike() {
    if (cpuTimer) {
      clearTimeout(cpuTimer);
      cpuTimer = null;
    }
    if (cpuWorker) {
      const workerToStop = cpuWorker;
      cpuWorker = null;
      workerToStop.terminate().catch(() => {});
    }
    state.activeChaos.cpu_spike = null;
  }

  function startCpuSpike(intensity = 0.8, durationSeconds = 0) {
    stopCpuSpike();
    const duty = Math.max(0.2, Math.min(0.95, Number(intensity) || 0.8));
    const sliceMs = 100;
    const busyMs = Math.round(sliceMs * duty);
    const idleMs = Math.max(5, sliceMs - busyMs);

    const workerCode = `
      const busyMs = ${busyMs};
      const idleMs = ${idleMs};
      let sink = 0;
      function cycle() {
        const end = Date.now() + busyMs;
        while (Date.now() < end) {
          sink += Math.sqrt(Math.random() * 99999);
        }
        if (sink > 1e12) sink = 0;
        setTimeout(cycle, idleMs);
      }
      cycle();
    `;
    cpuWorker = new Worker(workerCode, { eval: true });
    state.activeChaos.cpu_spike = {
      enabled: true,
      intensity: duty,
      startedAt: new Date().toISOString(),
    };
    if (durationSeconds > 0) {
      cpuTimer = setTimeout(() => {
        stopCpuSpike();
        log('info', 'chaos_auto_stopped', 'cpu_spike auto-stopped after duration');
      }, durationSeconds * 1000);
    }
    log('warn', 'chaos_started', 'cpu_spike enabled', { mode: 'cpu_spike', intensity: duty });
  }

  function releaseLeakBuffers() {
    leakChunks.length = 0;
    if (typeof global.gc === 'function') {
      try {
        global.gc();
      } catch {
        // Ignore GC invocation failure.
      }
    }
  }

  function stopMemoryLeak() {
    if (memoryTimer) {
      clearInterval(memoryTimer);
      memoryTimer = null;
    }
    if (memoryAutoStopTimer) {
      clearTimeout(memoryAutoStopTimer);
      memoryAutoStopTimer = null;
    }
    releaseLeakBuffers();
    state.activeChaos.memory_leak = null;
  }

  function startMemoryLeak(targetMb = 88, stepMb = 4, intervalMs = 1500, durationSeconds = 0) {
    stopMemoryLeak();
    // Cap RSS target safely below 128m container memory limit so container alerts without OOM crash.
    const safeTargetMb = Math.max(55, Math.min(96, Number(targetMb) || 88));
    const safeStepBytes = Math.max(1, Math.min(8, Number(stepMb) || 4)) * 1024 * 1024;
    const safeIntervalMs = Math.max(500, Math.min(10000, Number(intervalMs) || 1500));

    state.activeChaos.memory_leak = {
      enabled: true,
      targetMb: safeTargetMb,
      startedAt: new Date().toISOString(),
    };

    const allocateStep = () => {
      const containerMb = readContainerMemoryBytes() / (1024 * 1024);
      if (containerMb >= safeTargetMb) {
        return;
      }
      const buf = Buffer.alloc(safeStepBytes, 0xab);
      // Touch bytes periodically to ensure physical pages are committed to cgroup RSS.
      for (let i = 0; i < buf.length; i += 4096) {
        buf[i] = i & 0xff;
      }
      leakChunks.push(buf);
      const updatedContainerMb = readContainerMemoryBytes() / (1024 * 1024);
      log('warn', 'memory_pressure', 'memory leak buffer allocated', {
        container_memory_mb: Number(updatedContainerMb.toFixed(1)),
        rss_mb: Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(1)),
        target_mb: safeTargetMb,
        allocated_mb: leakChunks.reduce((acc, c) => acc + c.length, 0) / (1024 * 1024),
      });
    };

    allocateStep();
    memoryTimer = setInterval(allocateStep, safeIntervalMs);
    if (durationSeconds > 0) {
      memoryAutoStopTimer = setTimeout(() => {
        stopMemoryLeak();
        log('info', 'chaos_auto_stopped', 'memory_leak auto-stopped after duration');
      }, durationSeconds * 1000);
    }
    log('warn', 'chaos_started', 'memory_leak enabled', {
      mode: 'memory_leak',
      target_mb: safeTargetMb,
    });
  }

  function applyBadDeploy(opts = {}) {
    const commitSha = String(opts.commitSha || '9f8e7d6c5b4a');
    const previousSha = String(opts.previousSha || state.baselineCommitSha);
    const version = String(opts.version || 'v1.4.2-bad');
    const timeoutMs = Number(opts.upstreamTimeoutMs || 50);

    state.previousVersion = state.version;
    state.previousSha = previousSha;
    state.commitSha = commitSha;
    state.version = version;
    state.upstreamTimeoutMs = timeoutMs;
    if ('strict_payment_timeout' in state.featureFlags) {
      state.featureFlags.strict_payment_timeout = true;
    }
    state.activeChaos.bad_deploy = {
      enabled: true,
      commitSha,
      previousSha,
      version,
      upstreamTimeoutMs: timeoutMs,
      startedAt: new Date().toISOString(),
    };
    log('error', 'deploy_activated', 'bad_deploy regression activated', {
      commit_sha: commitSha,
      previous_sha: previousSha,
      version,
      upstream_timeout_ms: timeoutMs,
    });
  }

  function rollbackDeploy(targetSha) {
    const before = {
      version: state.version,
      commitSha: state.commitSha,
      upstreamTimeoutMs: state.upstreamTimeoutMs,
    };
    const resolvedSha = targetSha || state.previousSha || state.baselineCommitSha;
    const targetVersion =
      resolvedSha === state.baselineCommitSha
        ? state.baselineVersion
        : state.previousVersion || state.baselineVersion;
    state.previousVersion = before.version;
    state.version = targetVersion;
    state.commitSha = resolvedSha;
    state.previousSha = before.commitSha;
    state.upstreamTimeoutMs = state.baselineUpstreamTimeoutMs;
    if ('strict_payment_timeout' in state.featureFlags) {
      state.featureFlags.strict_payment_timeout = false;
    }
    state.activeChaos.bad_deploy = null;
    state.rollbackCount += 1;
    const after = {
      version: state.version,
      commitSha: state.commitSha,
      upstreamTimeoutMs: state.upstreamTimeoutMs,
    };
    log('info', 'deploy_rolled_back', 'rolled back service version', { before, after });
    return { before, after };
  }

  function clearRuntimeChaos() {
    stopCpuSpike();
    stopMemoryLeak();
    if (dbAutoStopTimer) clearTimeout(dbAutoStopTimer);
    if (errorAutoStopTimer) clearTimeout(errorAutoStopTimer);
    if (latencyAutoStopTimer) clearTimeout(latencyAutoStopTimer);
    dbAutoStopTimer = null;
    errorAutoStopTimer = null;
    latencyAutoStopTimer = null;
    state.activeChaos.db_slowdown = null;
    state.activeChaos.error_rate = null;
    state.activeChaos.latency = null;
  }

  function stopChaosMode(mode) {
    if (mode === 'cpu_spike') {
      stopCpuSpike();
    } else if (mode === 'memory_leak') {
      stopMemoryLeak();
    } else if (mode === 'bad_deploy') {
      rollbackDeploy(state.baselineCommitSha);
    } else if (mode === 'db_slowdown') {
      if (dbAutoStopTimer) {
        clearTimeout(dbAutoStopTimer);
        dbAutoStopTimer = null;
      }
      state.activeChaos.db_slowdown = null;
    } else if (mode === 'error_rate') {
      if (errorAutoStopTimer) {
        clearTimeout(errorAutoStopTimer);
        errorAutoStopTimer = null;
      }
      state.activeChaos.error_rate = null;
    } else if (mode === 'latency') {
      if (latencyAutoStopTimer) {
        clearTimeout(latencyAutoStopTimer);
        latencyAutoStopTimer = null;
      }
      state.activeChaos.latency = null;
    } else if (mode === 'none') {
      stopCpuSpike();
      stopMemoryLeak();
      rollbackDeploy(state.baselineCommitSha);
      if (dbAutoStopTimer) clearTimeout(dbAutoStopTimer);
      if (errorAutoStopTimer) clearTimeout(errorAutoStopTimer);
      if (latencyAutoStopTimer) clearTimeout(latencyAutoStopTimer);
      dbAutoStopTimer = null;
      errorAutoStopTimer = null;
      latencyAutoStopTimer = null;
      state.activeChaos.db_slowdown = null;
      state.activeChaos.error_rate = null;
      state.activeChaos.latency = null;
    }
  }

  function getActiveTimeoutMs() {
    if (
      state.activeChaos.bad_deploy &&
      state.featureFlags.strict_payment_timeout === false
    ) {
      return state.baselineUpstreamTimeoutMs;
    }
    return state.upstreamTimeoutMs;
  }

  function getStatusPayload() {
    const rssBytes = process.memoryUsage().rss;
    const containerMemBytes = readContainerMemoryBytes();
    const allocatedBytes = leakChunks.reduce((acc, c) => acc + c.length, 0);
    return {
      service: state.service,
      version: state.version,
      previousVersion: state.previousVersion,
      commitSha: state.commitSha,
      previousSha: state.previousSha,
      replicas: state.replicas,
      featureFlags: { ...state.featureFlags },
      upstreamTimeoutMs: getActiveTimeoutMs(),
      containerMemoryMb: Number((containerMemBytes / (1024 * 1024)).toFixed(2)),
      memoryRssMb: Number((rssBytes / (1024 * 1024)).toFixed(2)),
      allocatedLeakMb: Number((allocatedBytes / (1024 * 1024)).toFixed(2)),
      activeChaos: state.activeChaos,
      ready: state.ready,
      startedAt: state.startedAt,
      lastRestartAt: state.lastRestartAt,
      restartCount: state.restartCount,
      rollbackCount: state.rollbackCount,
      timestamp: new Date().toISOString(),
    };
  }

  // --- Utilities exposed to service route handlers ---
  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function simulateDbQuery(operation, baseMinMs = 12, baseMaxMs = 35) {
    return tracer.startActiveSpan(`db.${operation}`, { kind: SpanKind.CLIENT }, async (span) => {
      const startNs = process.hrtime.bigint();
      let delayMs = baseMinMs + Math.random() * (baseMaxMs - baseMinMs);
      const slowdown = state.activeChaos.db_slowdown;
      const cacheMitigated = state.featureFlags.catalog_cache === true;

      if (slowdown && !cacheMitigated) {
        const target = Number(slowdown.latencyMs || 1100);
        delayMs = target + Math.random() * 250;
      }

      span.setAttribute('db.system', 'postgresql');
      span.setAttribute('db.operation', operation);
      await sleep(delayMs);

      const elapsedSec = Number(process.hrtime.bigint() - startNs) / 1e9;
      dbQueryDuration.observe({ service: name }, elapsedSec);
      if (slowdown && !cacheMitigated) {
        span.setAttribute('db.slow_query', true);
        log('warn', 'db_slow_query', `slow DB query during ${operation}`, {
          operation,
          duration_ms: Number((elapsedSec * 1000).toFixed(1)),
        });
      }
      span.end();
      return { durationMs: Number((elapsedSec * 1000).toFixed(1)), cached: cacheMitigated };
    });
  }

  async function callUpstream(upstreamName, url, fetchOptions = {}) {
    return tracer.startActiveSpan(
      `HTTP ${fetchOptions.method || 'GET'} ${upstreamName}`,
      { kind: SpanKind.CLIENT },
      async (span) => {
        const timeoutMs = fetchOptions.timeoutMs ?? getActiveTimeoutMs();
        const headers = { ...(fetchOptions.headers || {}) };
        propagation.inject(context.active(), headers);
        span.setAttribute('peer.service', upstreamName);
        span.setAttribute('http.url', url);
        span.setAttribute('http.timeout_ms', timeoutMs);

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
          const response = await fetch(url, {
            method: fetchOptions.method || 'GET',
            headers,
            body: fetchOptions.body,
            signal: controller.signal,
          });
          clearTimeout(timer);
          span.setAttribute('http.status_code', response.status);
          const text = await response.text();
          let body = null;
          try {
            body = JSON.parse(text);
          } catch {
            body = { raw: text };
          }
          if (response.status >= 500) {
            span.setStatus({ code: SpanStatusCode.ERROR, message: `HTTP ${response.status}` });
          }
          return { status: response.status, ok: response.ok, body };
        } catch (err) {
          clearTimeout(timer);
          const isTimeout = err instanceof Error && err.name === 'AbortError';
          if (isTimeout) {
            incCounter(upstreamTimeouts, { service: name, upstream: upstreamName });
            otelUpstreamTimeoutCounter.add(1, { service: name, upstream: upstreamName });
            log('error', 'upstream_timeout', `upstream timeout calling ${upstreamName}`, {
              upstream: upstreamName,
              timeout_ms: timeoutMs,
              url,
            });
          } else {
            log('error', 'upstream_error', `upstream call failed for ${upstreamName}`, {
              upstream: upstreamName,
              error: err instanceof Error ? err.message : 'unknown_error',
            });
          }
          span.recordException(err instanceof Error ? err : new Error(String(err)));
          span.setStatus({
            code: SpanStatusCode.ERROR,
            message: isTimeout ? 'upstream_timeout' : 'upstream_error',
          });
          const wrapped = new Error(isTimeout ? 'upstream_timeout' : 'upstream_error');
          wrapped.code = isTimeout ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_ERROR';
          wrapped.upstream = upstreamName;
          wrapped.timeoutMs = timeoutMs;
          throw wrapped;
        } finally {
          span.end();
        }
      },
    );
  }

  function renderPrometheusMetrics() {
    const lines = [];
    const usage = process.cpuUsage();
    const cpuSeconds = (usage.user + usage.system) / 1e6;
    const rssBytes = process.memoryUsage().rss;
    const containerMemBytes = readContainerMemoryBytes();
    const allocatedBytes = leakChunks.reduce((acc, c) => acc + c.length, 0);

    lines.push('# HELP http_requests_total Total HTTP requests processed');
    lines.push('# TYPE http_requests_total counter');
    for (const entry of requestCounts.values()) {
      const labels = Object.entries(entry.labels)
        .map(([k, v]) => `${k}="${escapeLabel(v)}"`)
        .join(',');
      lines.push(`http_requests_total{${labels}} ${entry.value}`);
    }

    lines.push(
      ...requestDuration.render(
        'http_request_duration_seconds',
        'HTTP request latency distribution in seconds',
      ),
    );
    lines.push(
      ...dbQueryDuration.render(
        'demo_db_query_duration_seconds',
        'Simulated database query latency distribution in seconds',
      ),
    );

    lines.push('# HELP demo_upstream_timeouts_total Total upstream HTTP timeouts');
    lines.push('# TYPE demo_upstream_timeouts_total counter');
    for (const entry of upstreamTimeouts.values()) {
      const labels = Object.entries(entry.labels)
        .map(([k, v]) => `${k}="${escapeLabel(v)}"`)
        .join(',');
      lines.push(`demo_upstream_timeouts_total{${labels}} ${entry.value}`);
    }

    lines.push('# HELP process_cpu_seconds_total Total user and system CPU time spent in seconds');
    lines.push('# TYPE process_cpu_seconds_total counter');
    lines.push(`process_cpu_seconds_total{service="${escapeLabel(name)}"} ${cpuSeconds.toFixed(6)}`);

    lines.push('# HELP process_resident_memory_bytes Resident memory size in bytes');
    lines.push('# TYPE process_resident_memory_bytes gauge');
    lines.push(`process_resident_memory_bytes{service="${escapeLabel(name)}"} ${rssBytes}`);

    lines.push('# HELP demo_container_memory_bytes Container cgroup working memory in bytes');
    lines.push('# TYPE demo_container_memory_bytes gauge');
    lines.push(`demo_container_memory_bytes{service="${escapeLabel(name)}"} ${containerMemBytes}`);

    lines.push('# HELP demo_memory_allocated_bytes Retained demo memory leak buffer size in bytes');
    lines.push('# TYPE demo_memory_allocated_bytes gauge');
    lines.push(`demo_memory_allocated_bytes{service="${escapeLabel(name)}"} ${allocatedBytes}`);

    lines.push('# HELP demo_service_info Service version and commit metadata');
    lines.push('# TYPE demo_service_info gauge');
    lines.push(
      `demo_service_info{service="${escapeLabel(name)}",version="${escapeLabel(state.version)}",commit_sha="${escapeLabel(state.commitSha)}",previous_sha="${escapeLabel(state.previousSha || '')}"} 1`,
    );

    lines.push('# HELP demo_chaos_active Active demo chaos mode indicator');
    lines.push('# TYPE demo_chaos_active gauge');
    for (const [mode, active] of Object.entries(state.activeChaos)) {
      lines.push(
        `demo_chaos_active{service="${escapeLabel(name)}",mode="${escapeLabel(mode)}"} ${active ? 1 : 0}`,
      );
    }

    lines.push('# HELP demo_replicas Simulated replica count');
    lines.push('# TYPE demo_replicas gauge');
    lines.push(`demo_replicas{service="${escapeLabel(name)}"} ${state.replicas}`);

    lines.push('# HELP demo_restarts_total Total control-API soft restarts executed');
    lines.push('# TYPE demo_restarts_total counter');
    lines.push(`demo_restarts_total{service="${escapeLabel(name)}"} ${state.restartCount}`);

    lines.push('# HELP demo_rollbacks_total Total control-API deploy rollbacks executed');
    lines.push('# TYPE demo_rollbacks_total counter');
    lines.push(`demo_rollbacks_total{service="${escapeLabel(name)}"} ${state.rollbackCount}`);

    lines.push('# HELP demo_feature_flag_enabled Feature flag state');
    lines.push('# TYPE demo_feature_flag_enabled gauge');
    for (const [flagKey, enabled] of Object.entries(state.featureFlags)) {
      lines.push(
        `demo_feature_flag_enabled{service="${escapeLabel(name)}",flag_key="${escapeLabel(flagKey)}"} ${enabled ? 1 : 0}`,
      );
    }

    return `${lines.join('\n')}\n`;
  }

  // --- HTTP server ---
  const server = http.createServer(async (req, res) => {
    const parsedUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = parsedUrl.pathname;
    const method = req.method || 'GET';

    // Lightweight probes & Prometheus scrape bypass tracing noise
    if (method === 'GET' && pathname === '/metrics') {
      const body = renderPrometheusMetrics();
      res.writeHead(200, {
        'content-type': 'text/plain; version=0.0.4; charset=utf-8',
        'content-length': Buffer.byteLength(body),
      });
      res.end(body);
      return;
    }

    if (method === 'GET' && pathname === '/health/live') {
      sendJson(res, 200, {
        status: 'ok',
        service: name,
        version: state.version,
        commitSha: state.commitSha,
        timestamp: new Date().toISOString(),
      });
      return;
    }

    if (method === 'GET' && pathname === '/health/ready') {
      sendJson(res, state.ready ? 200 : 503, {
        status: state.ready ? 'ok' : 'down',
        service: name,
        version: state.version,
        commitSha: state.commitSha,
        checks: { process: 'up' },
        timestamp: new Date().toISOString(),
      });
      return;
    }

    // Safe local demo-only control endpoints
    if (pathname.startsWith('/_control/')) {
      if (!verifyControlToken(req, controlToken)) {
        sendJson(res, 401, { error: 'unauthorized_demo_control' });
        return;
      }

      if (method === 'GET' && pathname === '/_control/status') {
        sendJson(res, 200, getStatusPayload());
        return;
      }

      if (method !== 'POST') {
        sendJson(res, 405, { error: 'method_not_allowed' });
        return;
      }

      let body;
      try {
        body = await readJsonBody(req);
      } catch (err) {
        sendJson(res, 400, { error: err instanceof Error ? err.message : 'invalid_json' });
        return;
      }

      if (pathname === '/_control/chaos') {
        const mode = String(body.mode || 'none');
        if (!ALLOWED_CHAOS_MODES.has(mode)) {
          sendJson(res, 400, { error: 'unsupported_chaos_mode', mode });
          return;
        }
        const enabled = body.enabled !== false && mode !== 'none';
        if (!enabled) {
          stopChaosMode(mode);
          log('info', 'chaos_stopped', `chaos mode ${mode} stopped`, { mode });
        } else if (mode === 'cpu_spike') {
          startCpuSpike(body.intensity, Number(body.durationSeconds || 0));
        } else if (mode === 'memory_leak') {
          startMemoryLeak(
            body.targetMb,
            body.stepMb,
            body.intervalMs,
            Number(body.durationSeconds || 0),
          );
        } else if (mode === 'bad_deploy') {
          applyBadDeploy(body);
        } else if (mode === 'db_slowdown') {
          const latencyMs = Math.max(100, Math.min(5000, Number(body.latencyMs || 1100)));
          state.activeChaos.db_slowdown = {
            enabled: true,
            latencyMs,
            startedAt: new Date().toISOString(),
          };
          if (dbAutoStopTimer) clearTimeout(dbAutoStopTimer);
          if (Number(body.durationSeconds || 0) > 0) {
            dbAutoStopTimer = setTimeout(
              () => stopChaosMode('db_slowdown'),
              Number(body.durationSeconds) * 1000,
            );
          }
          log('warn', 'chaos_started', 'db_slowdown enabled', {
            mode: 'db_slowdown',
            latency_ms: latencyMs,
          });
        } else if (mode === 'error_rate') {
          const errorRate = Math.max(0.05, Math.min(1, Number(body.errorRate || 0.5)));
          state.activeChaos.error_rate = {
            enabled: true,
            errorRate,
            startedAt: new Date().toISOString(),
          };
          if (errorAutoStopTimer) clearTimeout(errorAutoStopTimer);
          if (Number(body.durationSeconds || 0) > 0) {
            errorAutoStopTimer = setTimeout(
              () => stopChaosMode('error_rate'),
              Number(body.durationSeconds) * 1000,
            );
          }
          log('warn', 'chaos_started', 'error_rate enabled', {
            mode: 'error_rate',
            error_rate: errorRate,
          });
        } else if (mode === 'latency') {
          const latencyMs = Math.max(50, Math.min(5000, Number(body.latencyMs || 700)));
          state.activeChaos.latency = {
            enabled: true,
            latencyMs,
            startedAt: new Date().toISOString(),
          };
          if (latencyAutoStopTimer) clearTimeout(latencyAutoStopTimer);
          if (Number(body.durationSeconds || 0) > 0) {
            latencyAutoStopTimer = setTimeout(
              () => stopChaosMode('latency'),
              Number(body.durationSeconds) * 1000,
            );
          }
          log('warn', 'chaos_started', 'latency enabled', {
            mode: 'latency',
            latency_ms: latencyMs,
          });
        }
        sendJson(res, 200, { ok: true, demoOnly: true, status: getStatusPayload() });
        return;
      }

      // Accept both flat payloads and executor's `{ service, targetVersion, params: {...} }` envelope.
      const params =
        body && typeof body.params === 'object' && body.params !== null ? body.params : {};

      if (pathname === '/_control/rollback') {
        const rawSha =
          typeof body.targetSha === 'string'
            ? body.targetSha
            : typeof params.targetSha === 'string'
              ? params.targetSha
              : typeof body.targetVersion === 'string'
                ? body.targetVersion
                : undefined;
        const trimmedSha = rawSha ? rawSha.trim() : undefined;
        if (trimmedSha && !/^[a-fA-F0-9]{7,40}$/.test(trimmedSha)) {
          sendJson(res, 400, { error: 'invalid_target_sha' });
          return;
        }
        const result = rollbackDeploy(trimmedSha);
        sendJson(res, 200, {
          ok: true,
          demoOnly: true,
          action: 'rollback',
          summary: `Rolled back ${name} from ${result.before.commitSha} to ${result.after.commitSha}`,
          ...result,
          status: getStatusPayload(),
        });
        return;
      }

      if (pathname === '/_control/restart') {
        clearRuntimeChaos();
        state.ready = true;
        state.restartCount += 1;
        state.lastRestartAt = new Date().toISOString();
        const reason =
          typeof body.reason === 'string'
            ? body.reason
            : typeof params.reason === 'string'
              ? params.reason
              : 'control_api';
        log('info', 'service_restarted', 'soft demo restart executed', { reason });
        sendJson(res, 200, {
          ok: true,
          demoOnly: true,
          action: 'restart',
          reason,
          summary: `Restarted ${name} (restartCount=${state.restartCount})`,
          status: getStatusPayload(),
        });
        return;
      }

      if (pathname === '/_control/feature-flag') {
        const rawFlagKey =
          typeof body.flagKey === 'string' ? body.flagKey : params.flagKey;
        const rawEnabled =
          typeof body.enabled === 'boolean' ? body.enabled : params.enabled;
        const flagKey = String(rawFlagKey || '');
        if (!/^[a-z0-9_.-]{1,64}$/.test(flagKey) || typeof rawEnabled !== 'boolean') {
          sendJson(res, 400, { error: 'invalid_feature_flag_payload' });
          return;
        }
        const previous = Boolean(state.featureFlags[flagKey]);
        state.featureFlags[flagKey] = rawEnabled;
        log('info', 'feature_flag_updated', `feature flag ${flagKey} set to ${rawEnabled}`, {
          flag_key: flagKey,
          previous,
          enabled: rawEnabled,
        });
        sendJson(res, 200, {
          ok: true,
          demoOnly: true,
          action: 'feature_flag',
          flagKey,
          previous,
          enabled: rawEnabled,
          summary: `Set feature flag ${flagKey}=${rawEnabled} on ${name} (was ${previous})`,
          status: getStatusPayload(),
        });
        return;
      }

      if (pathname === '/_control/scale') {
        const rawTarget =
          body.targetReplicas !== undefined ? body.targetReplicas : params.targetReplicas;
        const target = Number(rawTarget);
        if (!Number.isInteger(target) || target < 1 || target > 10) {
          sendJson(res, 400, { error: 'invalid_replica_count', min: 1, max: 10 });
          return;
        }
        const previousReplicas = state.replicas;
        state.replicas = target;
        log('info', 'service_scaled', `simulated replicas changed to ${target}`, {
          previous_replicas: previousReplicas,
          target_replicas: target,
        });
        sendJson(res, 200, {
          ok: true,
          demoOnly: true,
          action: 'scale',
          previousReplicas,
          targetReplicas: target,
          summary: `Scaled ${name} replicas from ${previousReplicas} to ${target}`,
          status: getStatusPayload(),
        });
        return;
      }

      sendJson(res, 404, { error: 'unknown_control_endpoint' });
      return;
    }

    // Application routes with full W3C trace context propagation
    const extractedCtx = propagation.extract(context.active(), req.headers);
    const startNs = process.hrtime.bigint();
    let statusCode = 200;
    let routeLabel = pathname;

    await context.with(extractedCtx, async () => {
      await tracer.startActiveSpan(
        `${method} ${pathname}`,
        { kind: SpanKind.SERVER },
        async (span) => {
          span.setAttribute('http.method', method);
          span.setAttribute('http.target', pathname);
          span.setAttribute('service.commit_sha', state.commitSha);
          try {
            if (state.activeChaos.latency) {
              await sleep(Number(state.activeChaos.latency.latencyMs || 700));
            }
            if (
              state.activeChaos.error_rate &&
              Math.random() < Number(state.activeChaos.error_rate.errorRate || 0.5)
            ) {
              statusCode = 500;
              sendJson(res, 500, {
                error: 'injected_error',
                service: name,
                commitSha: state.commitSha,
              });
            } else {
              const result = await routes({
                req,
                method,
                pathname,
                parsedUrl,
                state,
                sleep,
                simulateDbQuery,
                callUpstream,
                log,
                readJsonBody,
              });
              statusCode = result.status;
              routeLabel = result.route || pathname;
              sendJson(res, statusCode, result.body);
            }
          } catch (err) {
            const code = err && typeof err === 'object' && 'code' in err ? err.code : '';
            statusCode = code === 'UPSTREAM_TIMEOUT' ? 504 : 502;
            const message = err instanceof Error ? err.message : 'internal_error';
            span.recordException(err instanceof Error ? err : new Error(message));
            span.setStatus({ code: SpanStatusCode.ERROR, message });
            sendJson(res, statusCode, {
              error: message,
              service: name,
              version: state.version,
              commitSha: state.commitSha,
            });
          } finally {
            const elapsedSec = Number(process.hrtime.bigint() - startNs) / 1e9;
            const elapsedMs = Number((elapsedSec * 1000).toFixed(2));
            span.setAttribute('http.status_code', statusCode);
            span.setAttribute('http.route', routeLabel);
            if (statusCode >= 500) {
              span.setStatus({ code: SpanStatusCode.ERROR, message: `HTTP ${statusCode}` });
            }
            incCounter(requestCounts, {
              service: name,
              method,
              route: routeLabel,
              status: String(statusCode),
            });
            requestDuration.observe({ service: name, route: routeLabel }, elapsedSec);
            otelReqCounter.add(1, {
              service: name,
              method,
              route: routeLabel,
              status: String(statusCode),
            });
            otelReqDuration.record(elapsedMs, {
              service: name,
              method,
              route: routeLabel,
              status: String(statusCode),
            });
            log(statusCode >= 500 ? 'error' : 'info', 'http_request', `${method} ${pathname}`, {
              method,
              path: pathname,
              route: routeLabel,
              status: statusCode,
              duration_ms: elapsedMs,
            });
            span.end();
          }
        },
      );
    });
  });

  server.listen(port, '0.0.0.0', () => {
    log('info', 'service_started', `${name} listening on :${port}`, {
      port,
      otlp_endpoint: otlpEndpoint,
      control_token_required: Boolean(controlToken),
    });
  });

  const shutdown = async () => {
    stopChaosMode('none');
    server.close();
    await Promise.allSettled([
      traceProvider.shutdown(),
      meterProvider.shutdown(),
      loggerProvider.shutdown(),
    ]);
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);

  return { server, state };
}
