import {
  computeActionBindingHash,
  type Action,
  type DryRunResult,
  type KillSwitchResponseSchema,
  type RiskLevel,
  type Role,
  type TypedActionParams,
} from '@opspilot/shared';
import type { Logger } from 'pino';
import type { z } from 'zod';
import type { AppEnv } from '../../config/env.js';
import { safeEqualHexOrString } from '../../lib/crypto.js';
import { Errors } from '../../lib/errors.js';
import { canApproveRisk } from '../../lib/rbac.js';
import type { RedisLike } from '../../lib/redis.js';
import { decryptTotpSecret, verifyTotpCode } from '../../lib/totp.js';
import type { QueueManager } from '../../queues/index.js';
import type { SocketEmitter } from '../../sockets/emitter.js';
import { recordAudit } from '../audit/service.js';
import { resolveTotpMasterKey } from '../auth/service.js';
import type { NotificationService } from '../notifications/service.js';
import { ensureOrganization, OrganizationModel } from '../organizations/model.js';
import { UserModel } from '../users/model.js';
import type { ExecutorClient } from './executorClient.js';
import { ActionModel, toActionDto } from './model.js';

export type KillSwitchState = z.infer<typeof KillSwitchResponseSchema>;

function killSwitchRedisKey(orgId: string): string {
  return `org:${orgId}:remediation_kill_switch`;
}

export function deriveActionBindingVersions(action: TypedActionParams): {
  targetService: string;
  currentVersion: string;
  targetVersion: string;
  paramsCanonical: string;
} {
  const targetService = action.params.service;
  switch (action.type) {
    case 'restart':
      return {
        targetService,
        currentVersion: 'running',
        targetVersion: 'restarted',
        paramsCanonical: JSON.stringify({ service: action.params.service, reason: action.params.reason }),
      };
    case 'rollback':
      return {
        targetService,
        currentVersion: action.params.currentSha ?? 'current',
        targetVersion: action.params.targetSha,
        paramsCanonical: JSON.stringify({
          service: action.params.service,
          currentSha: action.params.currentSha ?? 'current',
          targetSha: action.params.targetSha,
        }),
      };
    case 'scale':
      return {
        targetService,
        currentVersion: `replicas:${action.params.currentReplicas ?? 1}`,
        targetVersion: `replicas:${action.params.targetReplicas}`,
        paramsCanonical: JSON.stringify({
          service: action.params.service,
          currentReplicas: action.params.currentReplicas ?? 1,
          targetReplicas: action.params.targetReplicas,
        }),
      };
    case 'feature_flag':
      return {
        targetService,
        currentVersion: `${action.params.flagKey}:${String(!action.params.enabled)}`,
        targetVersion: `${action.params.flagKey}:${String(action.params.enabled)}`,
        paramsCanonical: JSON.stringify({
          service: action.params.service,
          flagKey: action.params.flagKey,
          enabled: action.params.enabled,
        }),
      };
  }
}

export function classifyActionRisk(action: TypedActionParams): {
  risk: RiskLevel;
  requiredRole: Role;
  rollbackPlan: string;
} {
  switch (action.type) {
    case 'restart':
      return {
        risk: 'low',
        requiredRole: 'approver',
        rollbackPlan: `Service ${action.params.service} restarts cleanly; re-run previous healthy container if health check fails.`,
      };
    case 'feature_flag':
      return {
        risk: 'medium',
        requiredRole: 'approver',
        rollbackPlan: `Set feature flag "${action.params.flagKey}" on ${action.params.service} back to ${String(!action.params.enabled)}.`,
      };
    case 'scale': {
      const isHigh = action.params.targetReplicas >= 8;
      return {
        risk: isHigh ? 'high' : 'medium',
        requiredRole: isHigh ? 'admin' : 'approver',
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
        warnings: ['High-risk action: requires admin approval and fresh TOTP verification.'],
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
    private readonly env: Pick<
      AppEnv,
      | 'NODE_ENV'
      | 'REMEDIATION_KILL_SWITCH'
      | 'ENFORCE_FOUR_EYES'
      | 'APPROVAL_EXPIRY_MINUTES'
      | 'TOTP_ENCRYPTION_KEY'
      | 'SESSION_HMAC_SECRET'
    >,
    private readonly redis: RedisLike,
    private readonly queues: QueueManager,
    private readonly emitter?: SocketEmitter,
    private readonly logger?: Logger,
    private readonly executorClient?: ExecutorClient,
    private readonly notificationService?: NotificationService,
  ) {}

  /** Checks both global env kill switch AND per-org persistent kill switch (with Redis cache). Fails closed on DB error. */
  public async getKillSwitchState(orgId: string): Promise<KillSwitchState> {
    if (!orgId || !orgId.trim()) {
      throw Errors.badRequest('orgId is required to check kill switch state', 'ORG_ID_REQUIRED');
    }
    if (this.env.REMEDIATION_KILL_SWITCH) {
      return {
        enabled: true,
        updatedBy: 'env',
        updatedAt: new Date(0).toISOString(),
        reason: 'Global kill switch enabled via environment configuration',
      };
    }

    const cacheKey = killSwitchRedisKey(orgId);
    const cached = await this.redis.get(cacheKey);
    if (cached) {
      try {
        return JSON.parse(cached) as KillSwitchState;
      } catch {
        // Fall through to OrganizationModel lookup
      }
    }

    const org = await OrganizationModel.findOne({ slug: orgId })
      .select({
        killSwitchEnabled: 1,
        killSwitchReason: 1,
        killSwitchUpdatedBy: 1,
        killSwitchUpdatedAt: 1,
      })
      .lean();

    if (org) {
      const state: KillSwitchState = {
        enabled: Boolean(org.killSwitchEnabled),
        updatedBy: org.killSwitchUpdatedBy ?? 'system',
        updatedAt: org.killSwitchUpdatedAt
          ? new Date(org.killSwitchUpdatedAt).toISOString()
          : new Date(0).toISOString(),
        reason: org.killSwitchReason ?? 'Kill switch inactive (default)',
      };
      await this.redis.set(cacheKey, JSON.stringify(state), { ex: 60 });
      return state;
    }

    return {
      enabled: false,
      updatedBy: 'system',
      updatedAt: new Date(0).toISOString(),
      reason: 'Kill switch inactive (default)',
    };
  }

  public async setKillSwitch(params: {
    orgId: string;
    enabled: boolean;
    reason: string;
    actorId: string;
    actorEmail: string;
    actorRole: Role;
    ip?: string;
    requestId?: string;
  }): Promise<KillSwitchState> {
    const now = new Date();
    const org = await ensureOrganization(params.orgId);
    org.killSwitchEnabled = params.enabled;
    org.killSwitchReason = params.reason;
    org.killSwitchUpdatedBy = params.actorEmail;
    org.killSwitchUpdatedAt = now;
    await org.save();

    const state: KillSwitchState = {
      enabled: params.enabled,
      updatedBy: params.actorEmail,
      updatedAt: now.toISOString(),
      reason: params.reason,
    };
    await this.redis.set(killSwitchRedisKey(params.orgId), JSON.stringify(state), { ex: 60 });

    await recordAudit(
      {
        orgId: params.orgId,
        actorId: params.actorId,
        actorRole: params.actorRole,
        eventType: 'action.kill_switch',
        resourceType: 'organization',
        resourceId: params.orgId,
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
    orgId: string;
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
    actionHash: string;
  }> {
    const { risk, requiredRole, rollbackPlan } = classifyActionRisk(params.action);
    const dryRunResult = buildDryRunResult(params.action);
    const binding = deriveActionBindingVersions(params.action);
    const actionHash = computeActionBindingHash({
      orgId: params.orgId,
      actionType: params.action.type,
      targetService: binding.targetService,
      currentVersion: binding.currentVersion,
      targetVersion: binding.targetVersion,
      paramsCanonical: binding.paramsCanonical,
    });

    const expiresAt = new Date(Date.now() + this.env.APPROVAL_EXPIRY_MINUTES * 60 * 1000);

    const doc = await ActionModel.create({
      orgId: params.orgId,
      incidentId: params.incidentId,
      type: params.action.type,
      params: params.action.params,
      risk,
      currentVersion: binding.currentVersion,
      targetVersion: binding.targetVersion,
      actionHash,
      idempotencyKey: null,
      dryRunResult: {
        ...dryRunResult,
        simulatedAt: new Date(dryRunResult.simulatedAt),
      },
      status: 'pending',
      requestedBy: params.requestedBy,
      requestedById: params.actorId,
      expiresAt,
      rollbackPlan,
      evidenceIds: [],
    });

    const dto = toActionDto(doc);
    this.emitter?.emitActionPending(dto, params.orgId);

    await recordAudit(
      {
        orgId: params.orgId,
        actorId: params.actorId,
        actorRole: params.actorRole,
        eventType: 'action.dry_run',
        resourceType: 'action',
        resourceId: dto.id,
        outcome: 'succeeded',
        ip: params.ip,
        requestId: params.requestId,
        metadata: { incidentId: params.incidentId, type: params.action.type, risk, actionHash },
      },
      this.logger,
    );

    await this.notificationService?.notifyPendingApproval({
      orgId: params.orgId,
      actionId: dto.id,
      incidentId: params.incidentId,
      actionType: dto.type,
      service: binding.targetService,
      risk: dto.risk,
      rollbackPlan: dto.rollbackPlan,
    });

    return { action: dto, dryRunResult, risk, rollbackPlan, requiredRole, actionHash };
  }

  public async approveAction(params: {
    orgId: string;
    actionId: string;
    actorId: string;
    actorEmail: string;
    actorRole: Role;
    totpCode?: string;
    actionHash?: string;
    nowMs?: number;
    ip?: string;
    requestId?: string;
  }): Promise<Action> {
    // Strict org scoping: cross-org ID returns 404!
    const doc = await ActionModel.findOne({ _id: params.actionId, orgId: params.orgId });
    if (!doc) {
      throw Errors.notFound('Remediation action not found', 'ACTION_NOT_FOUND');
    }

    // Per-org + global kill switch blocks all approvals unconditionally
    const killSwitch = await this.getKillSwitchState(params.orgId);
    if (killSwitch.enabled) {
      await recordAudit(
        {
          orgId: params.orgId,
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
        'Remediation kill switch is active for this organization. All approvals are blocked.',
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

    // Enforce tight approval expiry window (default 5 minutes, max 15 minutes)
    if (doc.expiresAt.getTime() <= Date.now()) {
      doc.status = 'expired';
      await doc.save();
      const expiredDto = toActionDto(doc);
      this.emitter?.emitActionUpdated(expiredDto, 'pending', params.orgId);
      await recordAudit(
        {
          orgId: params.orgId,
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

    // Recompute and verify cryptographic action binding hash
    const typedAction = { type: doc.type, params: doc.params } as TypedActionParams;
    const binding = deriveActionBindingVersions(typedAction);
    const recomputedHash = computeActionBindingHash({
      orgId: params.orgId,
      actionType: doc.type,
      targetService: binding.targetService,
      currentVersion: doc.currentVersion ?? binding.currentVersion,
      targetVersion: doc.targetVersion ?? binding.targetVersion,
      paramsCanonical: binding.paramsCanonical,
    });

    if (doc.actionHash && !safeEqualHexOrString(doc.actionHash, recomputedHash)) {
      await recordAudit(
        {
          orgId: params.orgId,
          actorId: params.actorId,
          actorRole: params.actorRole,
          eventType: 'action.approve',
          resourceType: 'action',
          resourceId: doc._id.toString(),
          outcome: 'denied',
          ip: params.ip,
          requestId: params.requestId,
          metadata: { reason: 'stored_action_hash_tampered' },
        },
        this.logger,
      );
      throw Errors.conflict(
        'Action parameters no longer match the approved binding hash',
        'ACTION_HASH_MISMATCH',
      );
    }

    const expectedHash = doc.actionHash ?? recomputedHash;
    if (params.actionHash && !safeEqualHexOrString(params.actionHash, expectedHash)) {
      await recordAudit(
        {
          orgId: params.orgId,
          actorId: params.actorId,
          actorRole: params.actorRole,
          eventType: 'action.approve',
          resourceType: 'action',
          resourceId: doc._id.toString(),
          outcome: 'denied',
          ip: params.ip,
          requestId: params.requestId,
          metadata: { reason: 'caller_action_hash_mismatch' },
        },
        this.logger,
      );
      throw Errors.conflict(
        'Provided actionHash does not match the exact pending action',
        'ACTION_HASH_MISMATCH',
      );
    }

    // Separation of duties (four-eyes principle) in production or when ENFORCE_FOUR_EYES=true
    const enforceFourEyes = this.env.NODE_ENV === 'production' || this.env.ENFORCE_FOUR_EYES;
    const isSelfApproval =
      (doc.requestedById && doc.requestedById === params.actorId) ||
      doc.requestedBy.toLowerCase() === params.actorEmail.toLowerCase();

    if (enforceFourEyes && isSelfApproval) {
      await recordAudit(
        {
          orgId: params.orgId,
          actorId: params.actorId,
          actorRole: params.actorRole,
          eventType: 'action.approve',
          resourceType: 'action',
          resourceId: doc._id.toString(),
          outcome: 'denied',
          ip: params.ip,
          requestId: params.requestId,
          metadata: { reason: 'separation_of_duties_violation' },
        },
        this.logger,
      );
      throw Errors.forbidden(
        'Separation of duties: requester cannot approve their own remediation action',
        'FOUR_EYES_REQUIRED',
      );
    }

    // Enforce role threshold
    if (doc.risk === 'high' && params.actorRole !== 'admin') {
      await recordAudit(
        {
          orgId: params.orgId,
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

    if (!canApproveRisk(params.actorRole, doc.risk)) {
      throw Errors.forbidden(
        `Role "${params.actorRole}" cannot approve remediation actions`,
        'INSUFFICIENT_ROLE',
      );
    }

    // Fresh TOTP bound to the exact actionHash (if user has totpEnabled, OR high-risk in production)
    const approverDoc = await UserModel.findOne({ _id: params.actorId, orgId: params.orgId });
    const mustVerifyTotp =
      Boolean(approverDoc?.totpEnabled) ||
      (doc.risk === 'high' && this.env.NODE_ENV === 'production');

    if (mustVerifyTotp) {
      if (!approverDoc?.totpEnabled || !approverDoc.totpSecretEncrypted) {
        throw Errors.forbidden(
          'TOTP enrollment is required to approve high-risk actions in production',
          'TOTP_ENROLLMENT_REQUIRED',
        );
      }
      if (!params.totpCode) {
        throw Errors.unauthorized(
          'Fresh 6-digit TOTP code is required to approve this action',
          'TOTP_REQUIRED',
        );
      }

      const masterKey = resolveTotpMasterKey(this.env);
      const secretBase32 = decryptTotpSecret(approverDoc.totpSecretEncrypted, masterKey);
      const totpResult = verifyTotpCode({
        secretBase32,
        code: params.totpCode,
        nowMs: params.nowMs,
        windowSteps: 1,
        lastUsedStep: approverDoc.totpLastUsedStep ?? null,
      });

      if (!totpResult.valid) {
        await recordAudit(
          {
            orgId: params.orgId,
            actorId: params.actorId,
            actorRole: params.actorRole,
            eventType: 'action.approve.totp_failed',
            resourceType: 'action',
            resourceId: doc._id.toString(),
            outcome: 'denied',
            ip: params.ip,
            requestId: params.requestId,
            metadata: { reason: totpResult.reason, actionHash: expectedHash },
          },
          this.logger,
        );
        throw Errors.unauthorized(
          'Invalid or already used TOTP code for this approval',
          totpResult.reason === 'replayed_step' ? 'TOTP_REPLAYED' : 'INVALID_TOTP',
        );
      }

      // Bind the TOTP step atomically to the user & exact actionHash in Redis
      const updatedUser = await UserModel.findOneAndUpdate(
        {
          _id: approverDoc._id,
          totpLastUsedStep: approverDoc.totpLastUsedStep ?? null,
        },
        { $set: { totpLastUsedStep: totpResult.matchedStep } },
        { returnDocument: 'after' },
      );
      if (!updatedUser) {
        throw Errors.unauthorized('TOTP code has already been used', 'TOTP_REPLAYED');
      }
      await this.redis.set(
        `totp_action_bind:${approverDoc._id.toString()}:${totpResult.matchedStep}`,
        expectedHash,
        { ex: 300 },
      );
    }

    const idempotencyKey = doc.idempotencyKey ?? `exec-${doc._id.toString()}`;
    doc.status = 'approved';
    doc.approvedBy = params.actorEmail;
    doc.approvedById = params.actorId;
    doc.actionHash = expectedHash;
    doc.idempotencyKey = idempotencyKey;
    await doc.save();

    await this.queues.enqueueRemediation({
      orgId: params.orgId,
      actionId: doc._id.toString(),
      incidentId: doc.incidentId,
      approvedBy: params.actorEmail,
      actionHash: expectedHash,
      idempotencyKey,
      type: doc.type,
      params: doc.params as Record<string, unknown>,
      approvedAt: new Date().toISOString(),
    });

    // Forward approved action ONLY to isolated executor service (never direct demo control URLs!)
    if (this.executorClient) {
      const execResult = await this.executorClient.execute({
        orgId: params.orgId,
        actionId: doc._id.toString(),
        incidentId: doc.incidentId,
        actionType: doc.type,
        targetService: binding.targetService,
        params: doc.params as Record<string, unknown>,
        currentVersion: doc.currentVersion ?? binding.currentVersion,
        targetVersion: doc.targetVersion ?? binding.targetVersion,
        actionHash: expectedHash,
        idempotencyKey,
        approvalStatus: 'approved',
        approvedBy: params.actorEmail,
        expiresAt: doc.expiresAt.toISOString(),
      });

      if (execResult.executedAt) doc.executedAt = new Date(execResult.executedAt);
      if (execResult.verifiedAt) doc.verifiedAt = new Date(execResult.verifiedAt);
      doc.verificationSummary = execResult.summary;
      if (execResult.status === 'verified') {
        doc.status = 'verified';
      } else if (execResult.status === 'unrecovered') {
        doc.status = 'unrecovered';
      } else if (execResult.status === 'failed' || execResult.status === 'cancelled') {
        doc.status = 'failed';
      }
      await doc.save();
    } else {
      this.logger?.warn(
        { orgId: params.orgId, actionId: doc._id.toString() },
        'Executor client is not configured; action queued and remains approved pending execution',
      );
    }

    const dto = toActionDto(doc);
    this.emitter?.emitActionUpdated(dto, 'pending', params.orgId);

    await recordAudit(
      {
        orgId: params.orgId,
        actorId: params.actorId,
        actorRole: params.actorRole,
        eventType: 'action.approve',
        resourceType: 'action',
        resourceId: dto.id,
        outcome: 'allowed',
        ip: params.ip,
        requestId: params.requestId,
        metadata: { risk: dto.risk, type: dto.type, actionHash: expectedHash, status: dto.status },
      },
      this.logger,
    );

    return dto;
  }

  public async rejectAction(params: {
    orgId: string;
    actionId: string;
    reason: string;
    actorId: string;
    actorEmail: string;
    actorRole: Role;
    ip?: string;
    requestId?: string;
  }): Promise<Action> {
    const doc = await ActionModel.findOne({ _id: params.actionId, orgId: params.orgId });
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
    doc.approvedById = params.actorId;
    await doc.save();
    const dto = toActionDto(doc);

    this.emitter?.emitActionUpdated(dto, 'pending', params.orgId);

    await recordAudit(
      {
        orgId: params.orgId,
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
