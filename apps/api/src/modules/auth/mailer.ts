import nodemailer, { type Transporter } from 'nodemailer';
import type { Logger } from 'pino';
import type { AppEnv } from '../../config/env.js';

export interface OtpEmailMessage {
  to: string;
  code: string;
  expiresInSeconds: number;
}

export interface OtpMailer {
  sendOtp(message: OtpEmailMessage): Promise<void>;
}

export class SmtpOtpMailer implements OtpMailer {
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

  public async sendOtp(message: OtpEmailMessage): Promise<void> {
    const minutes = Math.max(1, Math.ceil(message.expiresInSeconds / 60));
    await this.transporter.sendMail({
      from: this.env.SMTP_FROM,
      to: message.to,
      subject: 'Your OpsPilot verification code',
      text: [
        'Use the following 6-digit verification code to finish signing in to OpsPilot:',
        '',
        `  ${message.code}`,
        '',
        `This code expires in ${minutes} minute(s) and can only be used once.`,
        'If you did not request this sign-in, you can safely ignore this email.',
      ].join('\n'),
    });
  }
}

export class ConsoleOtpMailer implements OtpMailer {
  constructor(
    private readonly logger: Logger,
    nodeEnv: AppEnv['NODE_ENV'],
  ) {
    if (nodeEnv === 'production') {
      throw new Error('ConsoleOtpMailer is strictly forbidden in production.');
    }
  }

  public async sendOtp(message: OtpEmailMessage): Promise<void> {
    const minutes = Math.max(1, Math.ceil(message.expiresInSeconds / 60));
    this.logger.info(
      { to: message.to, expiresInMinutes: minutes, otpPreview: message.code },
      '[DEV CONSOLE OTP] Verification code generated (dev-only transport)',
    );
  }
}

export function createOtpMailer(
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
): OtpMailer {
  if (env.OTP_EMAIL_TRANSPORT === 'console') {
    if (env.NODE_ENV === 'production') {
      throw new Error(
        'OTP_EMAIL_TRANSPORT=console is strictly forbidden when NODE_ENV=production.',
      );
    }
    return new ConsoleOtpMailer(logger, env.NODE_ENV);
  }
  return new SmtpOtpMailer(env);
}
