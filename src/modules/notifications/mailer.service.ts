import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import nodemailer, { Transporter } from 'nodemailer';

export interface MailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  attachments?: { filename: string; content: string; contentType?: string }[];
}

/**
 * Envio de e-mail por SMTP (Azure Communication Services, Zoho, Google Workspace, SendGrid...).
 * Configure SMTP_URL, ex.: smtps://usuario:senha@smtp.servidor.com:465
 */
@Injectable()
export class MailerService {
  private readonly logger = new Logger(MailerService.name);
  private readonly transport: Transporter | null;
  private readonly from: string;

  constructor(config: ConfigService) {
    const url = config.get<string>('alerts.smtpUrl');
    this.from = config.get<string>('alerts.emailFrom') ?? 'alertas@sigmapi.local';
    this.transport = url ? nodemailer.createTransport(url) : null;
    if (!url) this.logger.warn('SMTP_URL não configurado: e-mails ficam registrados como não enviados.');
  }

  get configured() {
    return !!this.transport;
  }

  /** Devolve 'sent', ou lança erro. Sem SMTP configurado, devolve 'skipped'. */
  async send(msg: MailMessage): Promise<'sent' | 'skipped'> {
    if (!this.transport) return 'skipped';
    await this.transport.sendMail({ from: this.from, ...msg });
    return 'sent';
  }
}
