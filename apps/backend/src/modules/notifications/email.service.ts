import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';

@Injectable()
export class EmailService implements OnModuleInit {
  private readonly logger = new Logger(EmailService.name);
  private transporter: Transporter | null = null;
  private fromAddress = 'no-reply@haucex.local';

  onModuleInit(): void {
    const host = process.env['SMTP_HOST']?.trim();
    if (!host) {
      this.logger.log(
        'SMTP email notifications disabled (SMTP_HOST is not configured)',
      );
      return;
    }

    const port = Number(process.env['SMTP_PORT'] ?? '1025') || 1025;
    const secure = process.env['SMTP_SECURE'] === 'true';
    const user = process.env['SMTP_USER']?.trim();
    const pass = process.env['SMTP_PASS']?.trim();
    this.fromAddress =
      process.env['SMTP_FROM']?.trim() || 'HAU-CEX <no-reply@haucex.local>';

    this.transporter = nodemailer.createTransport({
      host,
      port,
      secure,
      ...(user && pass ? { auth: { user, pass } } : {}),
    });

    this.logger.log(`SMTP email transport ready (${host}:${port})`);
  }

  isEnabled(): boolean {
    return this.transporter !== null;
  }

  async sendNotificationEmail(
    toEmail: string,
    subject: string,
    textBody: string,
    htmlBody?: string,
  ): Promise<boolean> {
    if (!this.transporter || !toEmail) {
      return false;
    }

    try {
      await this.transporter.sendMail({
        from: this.fromAddress,
        to: toEmail,
        subject,
        text: textBody,
        html:
          htmlBody ?? `<pre style="font-family:sans-serif">${textBody}</pre>`,
      });
      return true;
    } catch (err) {
      this.logger.warn(
        `Failed to send email to ${toEmail}: ${err instanceof Error ? err.message : String(err)}`,
      );
      return false;
    }
  }
}
