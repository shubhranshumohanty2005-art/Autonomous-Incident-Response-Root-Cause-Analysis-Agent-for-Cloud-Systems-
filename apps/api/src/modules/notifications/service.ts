import {
  NotificationTypeSchema,
  type NotificationType,
  type Role,
  type Severity,
} from '@opspilot/shared';
import { trusted } from 'mongoose';
import nodemailer, { type Transporter } from 'nodemailer';
import type { Logger } from 'pino';
import type { AppEnv } from '../../config/env.js';
import { redactTextForOrg } from '../../lib/redaction.js';
import type { RedisLike } from '../../lib/redis.js';
import { UserModel } from '../users/model.js';

export interface NotificationEmailMessage {
  to: string[];
  subject: string;
  text: string;
  type: NotificationType;
  orgId: string;
}

export interface NotificationMailer {
  sendNotification(message: NotificationEmailMessage): Promise<void>;
}

export class SmtpNotificationMailer implements NotificationMailer {
  private readonly transporter: Transporter;

  constructor(
    private readonly env: Pick<
      AppEnv,
      'SMTP_HOST' | 'SMTP_PORT' | 'SMTP_SECURE' | 'SMTP_USER' | 'SMTP_PASS' | 'SMTP_FROM'
    >,
  ) {
    this.transporter = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE,
      auth: {
        user: env.SMTP_USER,
        pass: env.SMTP_PASS,
      },
    });
  }

  public async sendNotification(message: NotificationEmailMessage): Promise<void> {
    if (message.to.length === 0) return;
    await this.transporter.sendMail({
      from: this.env.SMTP_FROM,
      to: message.to.join(', '),
      subject: message.subject,
      text: message.text,
    });
  }
}

export class ConsoleNotificationMailer implements NotificationMailer {
  constructor(
    private readonly logger: Logger,
    nodeEnv: AppEnv['NODE_ENV'],
  ) {
    if (nodeEnv === 'production') {
      throw new Error('ConsoleNotificationMailer is strictly forbidden in production.');
    }
  }

  public async sendNotification(message: NotificationEmailMessage): Promise<void> {
    this.logger.info(
      {
        orgId: message.orgId,
        type: message.type,
        recipientCount: message.to.length,
        subject: message.subject,
      },
      '[DEV CONSOLE NOTIFICATION] Informational notification generated (dev-only transport)',
    );
  }
}

export function createNotificationMailer(
  env: Pick<
    AppEnv,
    | 'NODE_ENV'
    | 'OTP_EMAIL_TRANSPORT'
    | 'SMTP_HOST'
    | 'SMTP_PORT'
    | 'SMTP_SECURE'
    | 'SMTP_USER'
    | 'SMTP_PASS'
    | 'SMTP_FROM'
  >,
  logger: Logger,
): NotificationMailer {
  if (env.OTP_EMAIL_TRANSPORT === 'console') {
    if (env.NODE_ENV === 'production') {
      throw new Error(
        'OTP_EMAIL_TRANSPORT=console is strictly forbidden when NODE_ENV=production.',
      );
    }
    return new ConsoleNotificationMailer(logger, env.NODE_ENV);
  }
  return new SmtpNotificationMailer(env);
}

export type NotificationSendResult =
  | { sent: true; recipients: string[] }
  | {
      sent: false;
      reason: 'disabled' | 'no_recipients' | 'deduplicated' | 'rate_limited' | 'mailer_error';
    };

export type NotificationServiceEnv = Pick<
  AppEnv,
  | 'WEB_APP_URL'
  | 'NOTIFICATION_DEDUP_SECONDS'
  | 'NOTIFICATION_MAX_PER_HOUR'
  | 'NOTIFICATIONS_ENABLED'
>;

const ROLES_BY_NOTIFICATION_TYPE: Record<NotificationType, Role[]> = {
  critical_incident: ['responder', 'operator', 'admin'],
  pending_approval: ['approver', 'operator', 'admin'],
  model_switch: ['admin'],
};

function sanitizeHeaderLine(input: string): string {
  return input.replace(/[\r\n]+/g, ' ').trim();
}

export class NotificationService {
  constructor(
    private readonly env: NotificationServiceEnv,
    private readonly redis: RedisLike,
    private readonly mailer: NotificationMailer,
    private readonly logger?: Logger,
  ) {}

  private dashboardUrl(path: string): string {
    const base = this.env.WEB_APP_URL.replace(/\/+$/, '');
    const suffix = path.startsWith('/') ? path : `/${path}`;
    return `${base}${suffix}`;
  }

  private async resolveRecipients(orgId: string, type: NotificationType): Promise<string[]> {
    const roles = ROLES_BY_NOTIFICATION_TYPE[type];
    const users = await UserModel.find({
      orgId,
      role: trusted({ $in: roles }),
    })
      .select({ email: 1 })
      .lean();

    const unique = new Set<string>();
    for (const user of users) {
      const email = typeof user.email === 'string' ? user.email.trim().toLowerCase() : '';
      if (email) {
        unique.add(email);
      }
    }
    return [...unique];
  }

  /**
   * Sends a deduplicated, hourly-rate-limited, org-scoped, redacted informational email.
   * Never includes approval tokens, one-click approve URLs, actionHash links, or secrets.
   */
  public async dispatchNotification(params: {
    orgId: string;
    type: NotificationType;
    dedupKey: string;
    subject: string;
    bodyLines: string[];
  }): Promise<NotificationSendResult> {
    if (!this.env.NOTIFICATIONS_ENABLED) {
      return { sent: false, reason: 'disabled' };
    }

    const type = NotificationTypeSchema.parse(params.type);
    const orgId = params.orgId.trim();
    if (!orgId) {
      return { sent: false, reason: 'no_recipients' };
    }

    const recipients = await this.resolveRecipients(orgId, type);
    if (recipients.length === 0) {
      return { sent: false, reason: 'no_recipients' };
    }

    const normalizedDedup = params.dedupKey.replace(/\s+/g, '_').slice(0, 180);
    const dedupRedisKey = `notif:dedup:${orgId}:${type}:${normalizedDedup}`;
    const claimed = await this.redis.set(dedupRedisKey, '1', {
      ex: this.env.NOTIFICATION_DEDUP_SECONDS,
      nx: true,
    });
    if (claimed !== 'OK') {
      return { sent: false, reason: 'deduplicated' };
    }

    const rateKey = `notif:rate:${orgId}:${type}`;
    const currentCount = await this.redis.incr(rateKey);
    if (currentCount === 1) {
      await this.redis.expire(rateKey, 3600);
    }
    if (currentCount > this.env.NOTIFICATION_MAX_PER_HOUR) {
      return { sent: false, reason: 'rate_limited' };
    }

    const redactedSubject = sanitizeHeaderLine(
      await redactTextForOrg(orgId, params.subject),
    );
    const redactedText = await redactTextForOrg(orgId, params.bodyLines.join('\n'));

    try {
      await this.mailer.sendNotification({
        to: recipients,
        subject: redactedSubject,
        text: redactedText,
        type,
        orgId,
      });
      return { sent: true, recipients };
    } catch (err) {
      this.logger?.warn(
        { err, orgId, type, recipientCount: recipients.length },
        'Failed to deliver informational notification email',
      );
      return { sent: false, reason: 'mailer_error' };
    }
  }

  public async notifyCriticalIncident(params: {
    orgId: string;
    incidentId: string;
    title: string;
    severity: Severity;
    services: string[];
    summary?: string;
  }): Promise<NotificationSendResult> {
    const viewUrl = this.dashboardUrl(`/incidents/${encodeURIComponent(params.incidentId)}`);
    return this.dispatchNotification({
      orgId: params.orgId,
      type: 'critical_incident',
      dedupKey: params.incidentId,
      subject: `[OpsPilot] Critical Incident: ${params.title}`,
      bodyLines: [
        `A critical incident was opened for organization "${params.orgId}".`,
        '',
        `Incident ID: ${params.incidentId}`,
        `Title: ${params.title}`,
        `Severity: ${params.severity}`,
        `Affected services: ${params.services.join(', ')}`,
        ...(params.summary ? [`Summary: ${params.summary}`] : []),
        '',
        `Inspect incident in OpsPilot (read-only link): ${viewUrl}`,
        '',
        'This is an informational alert. Sign in to OpsPilot to investigate.',
      ],
    });
  }

  public async notifyPendingApproval(params: {
    orgId: string;
    actionId: string;
    incidentId: string;
    actionType: string;
    service: string;
    risk: string;
    rollbackPlan: string;
  }): Promise<NotificationSendResult> {
    const approvalsUrl = this.dashboardUrl('/approvals');
    return this.dispatchNotification({
      orgId: params.orgId,
      type: 'pending_approval',
      dedupKey: params.actionId,
      subject: `[OpsPilot] Pending Remediation Approval (${params.risk}): ${params.actionType} on ${params.service}`,
      bodyLines: [
        `A remediation action is awaiting human review in organization "${params.orgId}".`,
        '',
        `Action ID: ${params.actionId}`,
        `Incident ID: ${params.incidentId}`,
        `Action Type: ${params.actionType}`,
        `Target Service: ${params.service}`,
        `Risk Level: ${params.risk}`,
        `Rollback Plan: ${params.rollbackPlan}`,
        '',
        `Review pending approvals in OpsPilot (read-only link): ${approvalsUrl}`,
        '',
        'This is an informational alert. Approvals require authenticated interactive review and TOTP in OpsPilot.',
      ],
    });
  }

  public async notifyModelSwitch(params: {
    orgId: string;
    role: string;
    fromProvider: string;
    fromModel: string;
    toProvider: string;
    toModel: string;
    reason: string;
    statusCode?: number | null;
    detail?: string;
    incidentId?: string;
  }): Promise<NotificationSendResult> {
    const modelsUrl = this.dashboardUrl('/models');
    const dedupKey = `${params.role}:${params.fromProvider}:${params.fromModel}:${params.toProvider}:${params.toModel}:${params.reason}`;
    return this.dispatchNotification({
      orgId: params.orgId,
      type: 'model_switch',
      dedupKey,
      subject: `[OpsPilot] Model Switch (${params.role}): ${params.fromProvider}/${params.fromModel} -> ${params.toProvider}/${params.toModel}`,
      bodyLines: [
        `An LLM model switch occurred for organization "${params.orgId}".`,
        '',
        `Role: ${params.role}`,
        `From: ${params.fromProvider} / ${params.fromModel}`,
        `To: ${params.toProvider} / ${params.toModel}`,
        `Reason: ${params.reason}`,
        ...(params.statusCode != null ? [`Status Code: ${params.statusCode}`] : []),
        ...(params.incidentId ? [`Incident ID: ${params.incidentId}`] : []),
        ...(params.detail ? [`Detail: ${params.detail}`] : []),
        '',
        `View Model Health in OpsPilot (read-only link): ${modelsUrl}`,
        '',
        'This is an informational notification for organization administrators.',
      ],
    });
  }
}
