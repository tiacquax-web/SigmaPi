import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import axios from 'axios';
import { AlertEvent, Events } from '../../common/events.js';
import { AlertRule } from './entities/alert-rule.entity.js';

/**
 * Envia as notificações configuradas na regra (webhook direto e e-mail).
 * Canais adicionais (WhatsApp, SMS, Telegram, push) entram aqui.
 */
@Injectable()
export class AlertNotifierService {
  private readonly logger = new Logger(AlertNotifierService.name);

  @OnEvent(Events.ALERT_OPENED, { async: true })
  async onAlertOpened({ alert, rule }: { alert: AlertEvent; rule: AlertRule | null }): Promise<void> {
    // Alarmes do provedor não têm regra; as notificações deles saem pelos webhooks de saída.
    const notify = rule?.notify ?? {};
    await Promise.allSettled(
      (notify.webhookUrls ?? []).map((url) =>
        axios.post(url, { type: 'alert.opened', alert }, { timeout: 10000 }).catch((err) => {
          this.logger.warn(`Falha ao notificar ${url}: ${err.message}`);
        }),
      ),
    );
    for (const email of notify.emails ?? []) {
      // TODO: integrar provedor de e-mail (SMTP/SES/SendGrid) usando SMTP_URL.
      this.logger.log(`[e-mail] para ${email}: [${alert.severity}] ${alert.message}`);
    }
  }
}
