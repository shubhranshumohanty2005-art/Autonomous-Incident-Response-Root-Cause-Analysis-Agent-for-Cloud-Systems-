import { Router, type Request, type Response } from 'express';
import { trusted } from 'mongoose';
import { OverviewMetricsResponseSchema } from '@opspilot/shared';
import { ActionModel } from '../actions/model.js';
import type { ActionsService } from '../actions/service.js';
import { AlertModel } from '../alerts/model.js';
import { IncidentModel, toIncidentDto } from '../incidents/model.js';
import { ServiceModel } from '../services/model.js';

export function createOverviewRouter(actionsService: ActionsService): Router {
  const router = Router();

  router.get('/', async (_req: Request, res: Response) => {
    const [
      totalServices,
      healthyServices,
      openIncidentsCount,
      awaitingApprovals,
      recentIncidentDocs,
      killSwitch,
      totalAlerts,
      totalIncidents,
      detectedIncidents,
    ] = await Promise.all([
      ServiceModel.countDocuments(),
      ServiceModel.countDocuments({ healthStatus: 'healthy' }),
      IncidentModel.countDocuments({
        status: trusted({ $in: ['open', 'investigating', 'awaiting_approval'] }),
      }),
      ActionModel.countDocuments({ status: 'pending' }),
      IncidentModel.find().sort({ startedAt: -1 }).limit(10),
      actionsService.getKillSwitchState(),
      AlertModel.countDocuments(),
      IncidentModel.countDocuments(),
      IncidentModel.find({ detectedAt: trusted({ $exists: true, $ne: null }) }).select({
        startedAt: 1,
        detectedAt: 1,
      }),
    ]);

    let medianTimeToDiagnosisMs: number | null = null;
    if (detectedIncidents.length > 0) {
      const durations = detectedIncidents
        .map((i) => (i.detectedAt ? i.detectedAt.getTime() - i.startedAt.getTime() : -1))
        .filter((ms) => ms >= 0)
        .sort((a, b) => a - b);
      if (durations.length > 0) {
        medianTimeToDiagnosisMs = durations[Math.floor(durations.length / 2)] ?? null;
      }
    }

    const alertNoiseReduction =
      totalAlerts > 0 && totalIncidents >= 0
        ? Math.max(0, Math.min(1, 1 - totalIncidents / totalAlerts))
        : null;

    res.status(200).json(
      OverviewMetricsResponseSchema.parse({
        healthyServices,
        totalServices,
        openIncidents: openIncidentsCount,
        awaitingApprovals,
        medianTimeToDiagnosisMs,
        alertNoiseReduction,
        killSwitchActive: killSwitch.enabled,
        dataSource: 'live',
        recentIncidents: recentIncidentDocs.map(toIncidentDto),
      }),
    );
  });

  return router;
}
