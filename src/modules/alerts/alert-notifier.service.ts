import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import axios from 'axios';
import { AlertEvent, Events } from '../../common/events.js';
import { AlertRule } from './entities/alert-rule.entity.js';

/**
 * Envia os webhooks diretos configurados na regra.
 * Os e-mails (da regra, do condomínio e da unidade) saem pelo NotificationsService.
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
  }
}
