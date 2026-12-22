import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import nodemailer, { Transporter } from 'nodemailer';

export interface MailAttachment {
  filename: string;
  content: string | Buffer;
  contentType?: string;
  /** Imagem dentro do corpo: <img src="cid:...">. */
  cid?: string;
}

export interface MailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  attachments?: MailAttachment[];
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
  private readonly fromAddress: string;

  constructor(config: ConfigService) {
    const url = config.get<string>('alerts.smtpUrl');
    this.from = config.get<string>('alerts.emailFrom') ?? 'alertas@sigmapi.local';
    this.fromAddress = this.from.match(/<([^>]+)>/)?.[1] ?? this.from;
    this.transport = url ? nodemailer.createTransport(url) : null;
    if (!url) this.logger.warn('SMTP_URL não configurado: e-mails ficam registrados como não enviados.');
  }

  get configured() {
    return !!this.transport;
  }

  /** Devolve 'sent', ou lança erro. Sem SMTP configurado, devolve 'skipped'. */
  /**
   * Remetente: nome da empresa e, se ela tiver um endereço próprio aceito pelo servidor SMTP,
   * esse endereço; senão o EMAIL_FROM padrão.
   */
  async send(msg: MailMessage, sender?: { name?: string; address?: string | null }): Promise<'sent' | 'skipped'> {
    if (!this.transport) return 'skipped';
    const address = sender?.address || this.fromAddress;
    const from = sender?.name ? { name: sender.name, address } : sender?.address ? address : this.from;
    await this.transport.sendMail({ from, ...msg });
    return 'sent';
  }
}
