import { Router, type Request, type Response } from 'express';
import { trusted } from 'mongoose';
import { TopologyResponseSchema } from '@opspilot/shared';
import { IncidentModel } from '../incidents/model.js';
import { ServiceModel } from '../services/model.js';

export function createTopologyRouter(): Router {
  const router = Router();

  router.get('/', async (req: Request, res: Response) => {
    const orgId = req.auth!.orgId;
    const [services, openIncidents] = await Promise.all([
      ServiceModel.find({ orgId }).sort({ tier: 1, name: 1 }),
      IncidentModel.find({
        orgId,
        status: trusted({ $in: ['open', 'investigating', 'awaiting_approval', 'mitigating', 'mitigated'] }),
      }).sort({ startedAt: -1 }),
    ]);

    const incidentCounts = new Map<string, number>();
    const blastServices = new Set<string>();
    const activeIncident = openIncidents[0] ?? null;

    for (const incident of openIncidents) {
      for (const svc of incident.services) {
        incidentCounts.set(svc, (incidentCounts.get(svc) ?? 0) + 1);
      }
    }
    if (activeIncident) {
      for (const svc of activeIncident.services) {
        blastServices.add(svc);
      }
    }

    const nodes = services.map((s) => ({
      id: s.name,
      name: s.name,
      tier: s.tier,
      healthStatus: s.healthStatus,
      openIncidents: incidentCounts.get(s.name) ?? 0,
      inBlastRadius: blastServices.has(s.name),
    }));

    const edges = services.flatMap((s) =>
      s.dependencies.map((dep) => ({
        id: `${s.name}->${dep}`,
        source: s.name,
        target: dep,
        inBlastRadius: blastServices.has(s.name) && blastServices.has(dep),
      })),
    );

    res.status(200).json(
      TopologyResponseSchema.parse({
        nodes,
        edges,
        activeIncidentId: activeIncident ? activeIncident._id.toString() : null,
      }),
    );
  });

  return router;
}
