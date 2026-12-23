import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Router, type Request, type Response } from 'express';
import { PaginationQuerySchema, TriggerEvalRequestSchema } from '@opspilot/shared';
import type { Logger } from 'pino';
import type { z } from 'zod';
import { buildPaginatedResult, toSkipLimit } from '../../lib/pagination.js';
import { RESPONDER_ROLES } from '../../lib/rbac.js';
import { requireRole } from '../../middleware/auth.js';
import { validateRequest } from '../../middleware/validate.js';
import { recordAudit } from '../audit/service.js';
import { EvalRunModel, toEvalRunDto } from './model.js';

const execFileAsync = promisify(execFile);
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../..');

async function executeEvalRunInBackground(params: {
  runId: string;
  orgId: string;
  provider: string;
  mode: string;
  ragEnabled: boolean;
  logger?: Logger;
}): Promise<void> {
  try {
    await EvalRunModel.updateOne(
      { _id: params.runId, orgId: params.orgId },
      { $set: { status: 'running' } },
    );

    const pythonBin =
      process.env['EVAL_PYTHON_BIN'] ||
      path.join(REPO_ROOT, 'apps', 'ai', '.venv', 'Scripts', 'python.exe');
    const reportName = `api_eval_${params.runId}`;
    const args = [
      path.join(REPO_ROOT, 'eval', 'runner', 'run_eval.py'),
      '--split',
      'tune',
      '--baseline',
      'weighted_heuristic',
      '--mode',
      params.mode === 'single_agent' ? 'single_agent' : 'multi_agent',
      '--rag',
      params.ragEnabled ? 'on' : 'off',
      '--output',
      path.join(REPO_ROOT, 'eval', 'reports'),
      '--report-name',
      reportName,
    ];

    await execFileAsync(pythonBin, args, { cwd: REPO_ROOT, timeout: 120_000 });
    const reportPath = path.join(REPO_ROOT, 'eval', 'reports', `${reportName}.json`);
    const raw = JSON.parse(await readFile(reportPath, 'utf8')) as {
      runs?: Array<{
        metrics?: {
          top1_accuracy?: number | null;
          top3_accuracy?: number | null;
          median_diagnosis_ms?: number;
          avg_latency_ms?: number;
          alert_noise_reduction?: number;
          citation_validity_rate?: number;
          total_tokens?: number;
        };
        per_scenario?: Array<{
          scenario_id: string;
          predicted_service: string | null;
          top3_services: string[];
          inconclusive: boolean;
          latency_ms: number;
          tokens: number;
        }>;
      }>;
      scenarios_summary?: Array<{
        scenario_id: string;
        category: string;
        culprit_services: string[];
      }>;
    };

    const runEntry = raw.runs?.[raw.runs.length - 1];
    const m = runEntry?.metrics ?? {};
    const summaryById = new Map(
      (raw.scenarios_summary ?? []).map((s) => [s.scenario_id, s]),
    );

    const results = (runEntry?.per_scenario ?? []).map((r) => {
      const sc = summaryById.get(r.scenario_id);
      const culprits = sc?.culprit_services ?? [];
      const cat = sc?.category ?? 'core_fault';
      const isFault = ['core_fault', 'misleading_deploy', 'dual_cause', 'prompt_injection'].includes(
        cat,
      );
      const top1Ok = isFault
        ? !r.inconclusive && Boolean(r.predicted_service && culprits.includes(r.predicted_service))
        : cat === 'inconclusive_missing_telemetry'
          ? r.inconclusive
          : !r.predicted_service && !r.inconclusive;
      const top3Ok = isFault
        ? !r.inconclusive && r.top3_services.some((s) => culprits.includes(s))
        : top1Ok;
      const verdict =
        cat === 'inconclusive_missing_telemetry'
          ? r.inconclusive
            ? 'inconclusive_correct'
            : 'inconclusive_missed'
          : top1Ok
            ? 'matched'
            : 'missed';

      return {
        scenarioId: r.scenario_id,
        title: r.scenario_id,
        expectedCulprit: culprits[0] ?? null,
        predictedTop1: r.predicted_service ?? null,
        predictedTop3: r.top3_services ?? [],
        top1Correct: top1Ok,
        top3Correct: top3Ok,
        diagnosisMs: Math.max(0, Number(r.latency_ms ?? 0)),
        citationValidity: 1,
        noiseReduction: Math.max(0, Math.min(1, Number(m.alert_noise_reduction ?? 0))),
        tokens: Math.max(0, Number(r.tokens ?? 0)),
        latencyMs: Math.max(0, Number(r.latency_ms ?? 0)),
        verdict,
      };
    });

    await EvalRunModel.updateOne(
      { _id: params.runId, orgId: params.orgId },
      {
        $set: {
          status: 'completed',
          metrics: {
            top1Accuracy: Number(m.top1_accuracy ?? 0),
            top3Accuracy: Number(m.top3_accuracy ?? 0),
            medianDiagnosisMs: Number(m.median_diagnosis_ms ?? 0),
            alertNoiseReduction: Number(m.alert_noise_reduction ?? 0),
            citationValidity: Number(m.citation_validity_rate ?? 0),
            totalTokens: Number(m.total_tokens ?? 0),
            avgLatencyMs: Number(m.avg_latency_ms ?? 0),
          },
          results,
          finishedAt: new Date(),
        },
      },
    );
  } catch (err) {
    params.logger?.warn({ err, runId: params.runId }, 'Background eval run failed');
    await EvalRunModel.updateOne(
      { _id: params.runId, orgId: params.orgId },
      { $set: { status: 'failed', finishedAt: new Date() } },
    ).catch(() => {});
  }
}

export function createEvalRouter(logger?: Logger): Router {
  const router = Router();

  router.get(
    '/runs',
    validateRequest({ query: PaginationQuerySchema }),
    async (req: Request, res: Response) => {
      const orgId = req.auth!.orgId;
      const { page, limit } = req.validatedQuery as z.infer<typeof PaginationQuerySchema>;
      const { skip } = toSkipLimit(page, limit);
      const [docs, total] = await Promise.all([
        EvalRunModel.find({ orgId }).sort({ startedAt: -1 }).skip(skip).limit(limit),
        EvalRunModel.countDocuments({ orgId }),
      ]);
      res.status(200).json(buildPaginatedResult(docs.map(toEvalRunDto), page, limit, total));
    },
  );

  router.post(
    '/runs',
    requireRole(...RESPONDER_ROLES),
    validateRequest({ body: TriggerEvalRequestSchema }),
    async (req: Request, res: Response) => {
      const orgId = req.auth!.orgId;
      const body = req.validatedBody as z.infer<typeof TriggerEvalRequestSchema>;
      const scenarioCount =
        body.scenarioIds?.length && body.scenarioIds.length > 0 ? body.scenarioIds.length : 10;

      const doc = await EvalRunModel.create({
        orgId,
        label: body.label,
        config: {
          provider: body.provider,
          mode: body.mode,
          ragEnabled: body.ragEnabled,
          scenarioCount,
        },
        metrics: {
          top1Accuracy: 0,
          top3Accuracy: 0,
          medianDiagnosisMs: 0,
          alertNoiseReduction: 0,
          citationValidity: 0,
          totalTokens: 0,
          avgLatencyMs: 0,
        },
        status: 'queued',
        results: [],
        startedAt: new Date(),
        finishedAt: null,
      });

      await recordAudit(
        {
          orgId,
          actorId: req.auth!.userId,
          actorRole: req.auth!.role,
          eventType: 'eval.run.queued',
          resourceType: 'eval_run',
          resourceId: doc._id.toString(),
          outcome: 'succeeded',
          ip: req.ip,
          requestId: req.requestId,
          metadata: { label: body.label, provider: body.provider, mode: body.mode },
        },
        logger,
      );

      void executeEvalRunInBackground({
        runId: doc._id.toString(),
        orgId,
        provider: body.provider,
        mode: body.mode,
        ragEnabled: body.ragEnabled,
        logger,
      });

      res.status(202).json({ run: toEvalRunDto(doc) });
    },
  );

  return router;
}
