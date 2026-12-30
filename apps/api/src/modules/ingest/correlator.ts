import type { Severity } from '@opspilot/shared';
import { trusted, type HydratedDocument } from 'mongoose';
import type { RedisLike } from '../../lib/redis.js';
import { AlertModel, type AlertDoc } from '../alerts/model.js';
import { IncidentModel, type IncidentDoc } from '../incidents/model.js';
import type { NotificationService } from '../notifications/service.js';
import { ServiceModel } from '../services/model.js';

const SEVERITY_RANK: Record<Severity, number> = {
  info: 0,
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};

function higherSeverity(a: Severity, b: Severity): Severity {
  return SEVERITY_RANK[a] >= SEVERITY_RANK[b] ? a : b;
}

/**
 * Finds the connected service dependency component containing `targetService`
 * within the specified `orgId` so cascading downstream/upstream alerts collapse into one incident.
 */
export async function resolveDependencyCluster(
  orgId: string,
  targetService: string,
): Promise<string[]> {
  const services = await ServiceModel.find({ orgId })
    .select({ name: 1, dependencies: 1 })
    .lean();

  if (services.length === 0) {
    return [targetService];
  }

  const adj = new Map<string, Set<string>>();
  const ensure = (name: string) => {
    let set = adj.get(name);
    if (!set) {
      set = new Set<string>();
      adj.set(name, set);
    }
    return set;
  };

  for (const svc of services) {
    ensure(svc.name);
    for (const dep of svc.dependencies ?? []) {
      ensure(svc.name).add(dep);
      ensure(dep).add(svc.name);
    }
  }

  if (!adj.has(targetService)) {
    return [targetService];
  }

  const visited = new Set<string>();
  const queue: string[] = [targetService];
  visited.add(targetService);

  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const neighbor of adj.get(cur) ?? []) {
      if (!visited.has(neighbor)) {
        visited.add(neighbor);
        queue.push(neighbor);
      }
    }
  }

  return Array.from(visited).sort();
}

export interface CorrelateAlertOptions {
  orgId: string;
  alert: HydratedDocument<AlertDoc>;
  redis: RedisLike;
  windowSeconds: number;
  cooldownSeconds: number;
  notificationService?: NotificationService;
}

export interface CorrelateAlertResult {
  incident: HydratedDocument<IncidentDoc>;
  created: boolean;
  correlatedBy: 'fingerprint' | 'dependency_cluster' | 'cooldown' | 'new';
}

/**
 * Correlates incoming alerts into a single Incident per:
 *   (orgId, timeWindow, fingerprint, service dependency graph)
 * with cooldown/hysteresis to prevent flapping alerts from spamming duplicate incidents.
 */
export async function correlateAlertIntoIncident(
  opts: CorrelateAlertOptions,
): Promise<CorrelateAlertResult> {
  const { orgId, alert, redis, windowSeconds, cooldownSeconds } = opts;
  const alertTimeMs = alert.startsAt.getTime();
  const windowBucket = Math.floor(alertTimeMs / (windowSeconds * 1000));
  const windowStart = new Date(alertTimeMs - windowSeconds * 1000);

  const fpKey = `corr:${orgId}:fp:${alert.fingerprint}:${windowBucket}`;
  const cooldownKey = `corr:${orgId}:cooldown:${alert.service}:${alert.category}`;

  // 1. Fast path: same fingerprint in the current org time window
  const existingByFpId = await redis.get(fpKey);
  if (existingByFpId) {
    const inc = await IncidentModel.findOne({ _id: existingByFpId, orgId });
    if (inc && inc.status !== 'resolved') {
      await attachAlertToIncident(alert, inc);
      return { incident: inc, created: false, correlatedBy: 'fingerprint' };
    }
  }

  // 2. Cooldown / hysteresis check to stop flapping alerts on same (orgId, service, category)
  if (cooldownSeconds > 0) {
    const cooldownIncId = await redis.get(cooldownKey);
    if (cooldownIncId) {
      const inc = await IncidentModel.findOne({ _id: cooldownIncId, orgId });
      if (inc) {
        await attachAlertToIncident(alert, inc);
        await redis.set(fpKey, inc._id.toString(), { ex: windowSeconds });
        return { incident: inc, created: false, correlatedBy: 'cooldown' };
      }
    }
  }

  // 3. Service dependency graph cluster match within the active time window
  const clusterServices = await resolveDependencyCluster(orgId, alert.service);
  const activeClusterIncident = await IncidentModel.findOne({
    orgId,
    status: trusted({ $in: ['open', 'investigating', 'awaiting_approval', 'mitigating', 'mitigated'] }),
    services: trusted({ $in: clusterServices }),
    startedAt: trusted({ $gte: windowStart }),
  }).sort({ startedAt: -1 });

  if (activeClusterIncident) {
    await attachAlertToIncident(alert, activeClusterIncident);
    await redis.set(fpKey, activeClusterIncident._id.toString(), { ex: windowSeconds });
    if (cooldownSeconds > 0) {
      await redis.set(cooldownKey, activeClusterIncident._id.toString(), { ex: cooldownSeconds });
    }
    return {
      incident: activeClusterIncident,
      created: false,
      correlatedBy: 'dependency_cluster',
    };
  }

  // 4. Open a brand-new correlated incident
  const incident = await IncidentModel.create({
    orgId,
    title: `${alert.service}: ${alert.category} (${alert.signal})`,
    severity: alert.severity,
    status: 'open',
    services: [alert.service],
    startedAt: alert.startsAt,
    detectedAt: new Date(),
    alertCount: 1,
    summary: alert.summary ?? `Alert ${alert.fingerprint} triggered on ${alert.service}.`,
    inconclusive: false,
  });

  await AlertModel.updateOne(
    { _id: alert._id, orgId },
    { $set: { incidentId: incident._id.toString() } },
  );
  alert.incidentId = incident._id.toString();

  await redis.set(fpKey, incident._id.toString(), { ex: windowSeconds });
  if (cooldownSeconds > 0) {
    await redis.set(cooldownKey, incident._id.toString(), { ex: cooldownSeconds });
  }

  if (incident.severity === 'critical' && opts.notificationService) {
    await opts.notificationService.notifyCriticalIncident({
      orgId,
      incidentId: incident._id.toString(),
      title: incident.title,
      severity: incident.severity,
      services: incident.services,
      summary: incident.summary ?? undefined,
    });
  }

  return { incident, created: true, correlatedBy: 'new' };
}

async function attachAlertToIncident(
  alert: HydratedDocument<AlertDoc>,
  incident: HydratedDocument<IncidentDoc>,
): Promise<void> {
  const nextServices = incident.services.includes(alert.service)
    ? incident.services
    : [...incident.services, alert.service];

  incident.services = nextServices;
  incident.severity = higherSeverity(incident.severity, alert.severity);
  incident.alertCount = (incident.alertCount ?? 0) + 1;
  await incident.save();

  await AlertModel.updateOne(
    { _id: alert._id, orgId: incident.orgId },
    { $set: { incidentId: incident._id.toString() } },
  );
  alert.incidentId = incident._id.toString();
}

export interface NoiseReductionMetrics {
  orgId: string;
  rawAlerts: number;
  groupedIncidents: number;
  noiseReduction: number | null;
}

/** Computes real measured alert noise reduction for an organization. */
export async function computeNoiseReductionMetrics(orgId: string): Promise<NoiseReductionMetrics> {
  const [rawAlerts, groupedIncidents] = await Promise.all([
    AlertModel.countDocuments({ orgId }),
    IncidentModel.countDocuments({ orgId }),
  ]);

  const noiseReduction =
    rawAlerts > 0 ? Math.max(0, Math.min(1, 1 - groupedIncidents / rawAlerts)) : null;

  return {
    orgId,
    rawAlerts,
    groupedIncidents,
    noiseReduction,
  };
}
