import type { Action, DryRunResult, KillSwitchResponseSchema, RiskLevel, Role, TypedActionParams } from '@opspilot/shared';
import type { Logger } from 'pino';
import type { z } from 'zod';
import type { AppEnv } from '../../config/env.js';
import { Errors } from '../../lib/errors.js';
import type { RedisLike } from '../../lib/redis.js';
import type { QueueManager } from '../../queues/index.js';
import type { SocketEmitter } from '../../sockets/emitter.js';
import { recordAudit } from '../audit/service.js';
import { ActionModel, toActionDto } from './model.js';

const KILL_SWITCH_REDIS_KEY = 'system:remediation_kill_switch';

export type KillSwitchState = z.infer<typeof KillSwitchResponseSchema>;

export function classifyActionRisk(action: TypedActionParams): {
  risk: RiskLevel;
  requiredRole: Role;
  rollbackPlan: string;
} {
  switch (action.type) {
    case 'restart':
      return {
        risk: 'low',
        requiredRole: 'operator',
        rollbackPlan: `Service ${action.params.service} restarts cleanly; re-run previous healthy container if health check fails.`,
      };
    case 'feature_flag':
      return {
        risk: 'medium',
        requiredRole: 'operator',
        rollbackPlan: `Set feature flag "${action.params.flagKey}" on ${action.params.service} back to ${String(!action.params.enabled)}.`,
      };
    case 'scale': {
      const isHigh = action.params.targetReplicas >= 8;
      return {
        risk: isHigh ? 'high' : 'medium',
        requiredRole: isHigh ? 'admin' : 'operator',
        rollbackPlan: `Scale ${action.params.service} back to ${action.params.currentReplicas ?? 1} replica(s).`,
      };
    }
    case 'rollback':
      return {
        risk: 'high',
        requiredRole: 'admin',
        rollbackPlan: `Re-deploy previous SHA ${action.params.currentSha ?? 'current'} on ${action.params.service} if regression persists.`,
      };
  }
}

export function buildDryRunResult(action: TypedActionParams): DryRunResult {
  const now = new Date().toISOString();
  switch (action.type) {
    case 'restart':
      return {
        summary: `Simulated rolling restart of service "${action.params.service}".`,
        expectedEffect: 'Clears hung connections and resets in-memory pools with brief readiness transition.',
        affectedServices: [action.params.service],
        warnings: ['Transient latency spike possible during container restart.'],
        reversible: true,
        simulatedAt: now,
      };
    case 'rollback':
      return {
        summary: `Simulated rollback of "${action.params.service}" to commit ${action.params.targetSha}.`,
        expectedEffect: 'Reverts recent code/config changes to the target known-good commit.',
        affectedServices: [action.params.service],
        warnings: ['High-risk action: requires admin approval and post-deploy metric verification.'],
        reversible: true,
        simulatedAt: now,
      };
    case 'scale':
      return {
        summary: `Simulated scaling of "${action.params.service}" to ${action.params.targetReplicas} replica(s).`,
        expectedEffect: 'Adjusts service concurrency headroom to relieve saturation or trim excess load.',
        affectedServices: [action.params.service],
        warnings:
          action.params.targetReplicas >= 8
            ? ['High replica count increases resource pressure; admin approval required.']
            : [],
        reversible: true,
        simulatedAt: now,
      };
    case 'feature_flag':
      return {
        summary: `Simulated toggling feature flag "${action.params.flagKey}" on "${action.params.service}" to ${String(action.params.enabled)}.`,
        expectedEffect: 'Modifies runtime behavior without redeployment.',
        affectedServices: [action.params.service],
        warnings: ['Verify dependent endpoints after flag toggle.'],
        reversible: true,
        simulatedAt: now,
      };
  }
}

export class ActionsService {
  constructor(
    private readonly env: Pick<AppEnv, 'REMEDIATION_KILL_SWITCH' | 'APPROVAL_EXPIRY_MINUTES'>,
    private readonly redis: RedisLike,
    private readonly queues: QueueManager,
    private readonly emitter?: SocketEmitter,
    private readonly logger?: Logger,
  ) {}

  public async getKillSwitchState(): Promise<KillSwitchState> {
    const raw = await this.redis.get(KILL_SWITCH_REDIS_KEY);
    if (raw) {
      try {
        return JSON.parse(raw) as KillSwitchState;
      } catch {
        // Fall through to env baseline
      }
    }
    return {
      enabled: this.env.REMEDIATION_KILL_SWITCH,
      updatedBy: 'env',
      updatedAt: new Date(0).toISOString(),
      reason: this.env.REMEDIATION_KILL_SWITCH
        ? 'Kill switch enabled via environment configuration'
        : 'Kill switch inactive (default)',
    };
  }

  public async setKillSwitch(params: {
    enabled: boolean;
    reason: string;
    actorId: string;
    actorEmail: string;
    actorRole: Role;
    ip?: string;
    requestId?: string;
  }): Promise<KillSwitchState> {
    const state: KillSwitchState = {
      enabled: params.enabled,
      updatedBy: params.actorEmail,
      updatedAt: new Date().toISOString(),
      reason: params.reason,
    };
    await this.redis.set(KILL_SWITCH_REDIS_KEY, JSON.stringify(state));

    await recordAudit(
      {
        actorId: params.actorId,
        actorRole: params.actorRole,
        eventType: 'action.kill_switch',
        resourceType: 'system',
        resourceId: 'remediation_kill_switch',
        outcome: 'succeeded',
        ip: params.ip,
        requestId: params.requestId,
        metadata: { enabled: params.enabled, reason: params.reason },
      },
      this.logger,
    );

    return state;
  }

  public async createDryRun(params: {
    incidentId: string;
    action: TypedActionParams;
    requestedBy: string;
    actorId: string;
    actorRole: Role;
    ip?: string;
    requestId?: string;
  }): Promise<{
    action: Action;
    dryRunResult: DryRunResult;
    risk: RiskLevel;
    rollbackPlan: string;
    requiredRole: Role;
  }> {
    const { risk, requiredRole, rollbackPlan } = classifyActionRisk(params.action);
    const dryRunResult = buildDryRunResult(params.action);
    const expiresAt = new Date(Date.now() + this.env.APPROVAL_EXPIRY_MINUTES * 60 * 1000);

    const doc = await ActionModel.create({
      incidentId: params.incidentId,
      type: params.action.type,
      params: params.action.params,
      risk,
      dryRunResult: {
        ...dryRunResult,
        simulatedAt: new Date(dryRunResult.simulatedAt),
      },
      status: 'pending',
      requestedBy: params.requestedBy,
      expiresAt,
      rollbackPlan,
      evidenceIds: [],
    });

    const dto = toActionDto(doc);
    this.emitter?.emitActionPending(dto);

    await recordAudit(
      {
        actorId: params.actorId,
        actorRole: params.actorRole,
        eventType: 'action.dry_run',
        resourceType: 'action',
        resourceId: dto.id,
        outcome: 'succeeded',
        ip: params.ip,
        requestId: params.requestId,
        metadata: { incidentId: params.incidentId, type: params.action.type, risk },
      },
      this.logger,
    );

    return { action: dto, dryRunResult, risk, rollbackPlan, requiredRole };
  }

  public async approveAction(params: {
    actionId: string;
    actorId: string;
    actorEmail: string;
    actorRole: Role;
    ip?: string;
    requestId?: string;
  }): Promise<Action> {
    const doc = await ActionModel.findById(params.actionId);
    if (!doc) {
      throw Errors.notFound('Remediation action not found', 'ACTION_NOT_FOUND');
    }

    // Kill switch blocks all executions unconditionally
    const killSwitch = await this.getKillSwitchState();
    if (killSwitch.enabled) {
      await recordAudit(
        {
          actorId: params.actorId,
          actorRole: params.actorRole,
          eventType: 'action.approve',
          resourceType: 'action',
          resourceId: doc._id.toString(),
          outcome: 'denied',
          ip: params.ip,
          requestId: params.requestId,
          metadata: { reason: 'kill_switch_active' },
        },
        this.logger,
      );
      throw Errors.conflict(
        'Global remediation kill switch is active. All approvals are blocked.',
        'KILL_SWITCH_ACTIVE',
        { reason: killSwitch.reason },
      );
    }

    if (doc.status !== 'pending') {
      throw Errors.conflict(
        `Action cannot be approved from status "${doc.status}"`,
        'ACTION_INVALID_STATUS',
      );
    }

    // Enforce 15-minute approval expiry
    if (doc.expiresAt.getTime() <= Date.now()) {
      doc.status = 'expired';
      await doc.save();
      const expiredDto = toActionDto(doc);
      this.emitter?.emitActionUpdated(expiredDto, 'pending');
      await recordAudit(
        {
          actorId: params.actorId,
          actorRole: params.actorRole,
          eventType: 'action.expired',
          resourceType: 'action',
          resourceId: expiredDto.id,
          outcome: 'denied',
          ip: params.ip,
          requestId: params.requestId,
        },
        this.logger,
      );
      throw Errors.conflict('Approval window for this action has expired', 'ACTION_EXPIRED');
    }

    // Enforce role threshold: high-risk strictly requires admin
    if (doc.risk === 'high' && params.actorRole !== 'admin') {
      await recordAudit(
        {
          actorId: params.actorId,
          actorRole: params.actorRole,
          eventType: 'action.approve',
          resourceType: 'action',
          resourceId: doc._id.toString(),
          outcome: 'denied',
          ip: params.ip,
          requestId: params.requestId,
          metadata: { risk: doc.risk, reason: 'high_risk_requires_admin' },
        },
        this.logger,
      );
      throw Errors.forbidden(
        'High-risk remediation actions require admin approval',
        'ADMIN_APPROVAL_REQUIRED',
      );
    }

    if (params.actorRole === 'viewer') {
      throw Errors.forbidden('Viewers cannot approve remediation actions', 'INSUFFICIENT_ROLE');
    }

    doc.status = 'approved';
    doc.approvedBy = params.actorEmail;
    await doc.save();
    const dto = toActionDto(doc);

    await this.queues.enqueueRemediation({
      actionId: dto.id,
      incidentId: dto.incidentId,
      approvedBy: params.actorEmail,
      type: dto.type,
      params: dto.params as Record<string, unknown>,
      approvedAt: new Date().toISOString(),
    });

    this.emitter?.emitActionUpdated(dto, 'pending');

    await recordAudit(
      {
        actorId: params.actorId,
        actorRole: params.actorRole,
        eventType: 'action.approve',
        resourceType: 'action',
        resourceId: dto.id,
        outcome: 'allowed',
        ip: params.ip,
        requestId: params.requestId,
        metadata: { risk: dto.risk, type: dto.type },
      },
      this.logger,
    );

    return dto;
  }

  public async rejectAction(params: {
    actionId: string;
    reason: string;
    actorId: string;
    actorEmail: string;
    actorRole: Role;
    ip?: string;
    requestId?: string;
  }): Promise<Action> {
    const doc = await ActionModel.findById(params.actionId);
    if (!doc) {
      throw Errors.notFound('Remediation action not found', 'ACTION_NOT_FOUND');
    }
    if (doc.status !== 'pending') {
      throw Errors.conflict(
        `Action cannot be rejected from status "${doc.status}"`,
        'ACTION_INVALID_STATUS',
      );
    }

    doc.status = 'rejected';
    doc.rejectionReason = params.reason;
    doc.approvedBy = params.actorEmail;
    await doc.save();
    const dto = toActionDto(doc);

    this.emitter?.emitActionUpdated(dto, 'pending');

    await recordAudit(
      {
        actorId: params.actorId,
        actorRole: params.actorRole,
        eventType: 'action.reject',
        resourceType: 'action',
        resourceId: dto.id,
        outcome: 'succeeded',
        ip: params.ip,
        requestId: params.requestId,
        metadata: { reason: params.reason },
      },
      this.logger,
    );

    return dto;
  }
}
