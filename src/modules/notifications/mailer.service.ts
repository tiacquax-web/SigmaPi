import { Injectable, Logger } from '@nestjs/common';
import nodemailer from 'nodemailer';
import { explainMailError, isTemporary } from '../mail/mail-errors.js';
import { MailRoute, MailSettingsService } from '../mail/mail-settings.service.js';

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

export interface MailSender {
  /** Nome exibido (marca da empresa ou do condomínio). */
  name?: string;
  /** Para onde vão as respostas (suporte da empresa). */
  replyTo?: string | null;
}

const RETRY_DELAYS_MS = [1_500, 5_000];

/**
 * Único ponto de saída de e-mails. O caminho e o endereço do remetente são os que a empresa da
 * operação atual escolheu (ver MailSettingsService); quem envia só informa o nome e a resposta.
 */
@Injectable()
export class MailerService {
  private readonly logger = new Logger(MailerService.name);

  constructor(private readonly settings: MailSettingsService) {}

  /** A empresa atual tem por onde enviar. */
  ready(): Promise<boolean> {
    return this.settings.ready();
  }

  /** Devolve 'sent', ou lança erro com a explicação. Sem nenhum envio configurado, devolve 'skipped'. */
  async send(msg: MailMessage, sender: MailSender = {}): Promise<'sent' | 'skipped'> {
    const route = await this.settings.route();
    if (!route) return 'skipped';
    const name = sender.name || route.defaultName;
    const mail = { ...msg, from: name ? { name, address: route.address } : route.address, replyTo: sender.replyTo || undefined };
    try {
      await this.deliver(route, mail);
    } catch (e) {
      const text = explainMailError(e, route.port);
      // Endereço do destinatário recusado não é defeito da configuração.
      if ((e as { code?: string }).code !== 'EENVELOPE') await this.settings.reportResult(route.ownerId, text);
      throw new Error(text, { cause: e });
    }
    await this.settings.reportResult(route.ownerId, null);
    return 'sent';
  }

  private async deliver(route: MailRoute, mail: object) {
    const transport = nodemailer.createTransport(route.transport);
    for (let i = 0; ; i++) {
      try {
        await transport.sendMail(mail);
        return;
      } catch (e) {
        if (i >= RETRY_DELAYS_MS.length || !isTemporary(e)) throw e;
        this.logger.warn(`Servidor de e-mail pediu para esperar: ${e instanceof Error ? e.message : e}`);
        await new Promise((r) => setTimeout(r, RETRY_DELAYS_MS[i]));
      }
    }
  }
}
