import { Injectable, Logger } from '@nestjs/common';
import { currentTenantId } from '../../common/tenancy/tenant-context.js';
import { OnEvent } from '@nestjs/event-emitter';
import { InjectRepository } from '@nestjs/typeorm';
import axios from 'axios';
import { createHmac, randomBytes, randomUUID } from 'crypto';
import { Repository } from 'typeorm';
import { AlertEvent, DeviceStatusEvent, Events, ReadingsIngestedEvent } from '../../common/events.js';
import { CondoContextService } from '../condominiums/condo-context.service.js';
import { NotificationLogService } from '../notifications/log/notification-log.service.js';
import { CreateWebhookSubscriptionDto } from './dto/webhook-subscription.dto.js';
import { WebhookSubscription } from './entities/webhook-subscription.entity.js';

const RETRIES = [0, 2000, 10000, 60000];

/**
 * Envia eventos do SigmaPi para os outros sistemas (push).
 * Corpo: { id, type, createdAt, data }. Assinatura: X-SigmaPi-Signature = sha256=HMAC(secret, corpo).
 */
@Injectable()
export class WebhookDispatcherService {
  private readonly logger = new Logger(WebhookDispatcherService.name);

  constructor(
    @InjectRepository(WebhookSubscription) private readonly repo: Repository<WebhookSubscription>,
    private readonly context: CondoContextService,
    private readonly log: NotificationLogService,
  ) {}

  list() {
    return this.repo.find({ order: { createdAt: 'DESC' } });
  }

  async create(dto: CreateWebhookSubscriptionDto) {
    const secret = 'whsec_' + randomBytes(24).toString('base64url');
    const saved = await this.repo.save(this.repo.create({ ...dto, secret }));
    return { ...saved, secret };
  }

  async remove(id: string) {
    await this.repo.delete(id);
  }

  @OnEvent(Events.READINGS_INGESTED, { async: true })
  onReadings(e: ReadingsIngestedEvent) {
    return this.dispatch(Events.READINGS_INGESTED, e);
  }

  /**
   * Alertas vão com o contexto: condomínio, unidade (com o código do seu sistema e o e-mail
   * do responsável) e os contatos do condomínio, para o seu sistema decidir quem avisar.
   */
  @OnEvent(Events.ALERT_OPENED, { async: true })
  async onAlertOpened(e: { alert: AlertEvent }) {
    return this.dispatchAlert(Events.ALERT_OPENED, e.alert);
  }

  @OnEvent(Events.ALERT_UPDATED, { async: true })
  onAlertUpdated(e: { alert: AlertEvent }) {
    return this.dispatchAlert(Events.ALERT_UPDATED, e.alert);
  }

  private async dispatchAlert(type: string, alert: AlertEvent) {
    const context = await this.context.forAlert(alert).catch(() => null);
    return this.dispatch(type, { ...alert, context }, context?.condominium?.id ?? null, alert.message);
  }

  @OnEvent(Events.CONDO_DIGEST, { async: true })
  onDigest(d: { condominium: { id: string; name: string } }) {
    return this.dispatch(Events.CONDO_DIGEST, d, d.condominium.id, `Resumo do dia · ${d.condominium.name}`);
  }

  @OnEvent(Events.LEAK_SUSPECTED, { async: true })
  onLeak(d: { condominium: { id: string; name: string }; unit: { label: string } | null; name: string }) {
    return this.dispatch(Events.LEAK_SUSPECTED, d, d.condominium.id, `Suspeita de vazamento · ${d.unit?.label ?? d.name}`);
  }

  @OnEvent(Events.CONSUMPTION_REPORT, { async: true })
  onReport(d: { condominium: { id: string; name: string } }) {
    return this.dispatch(Events.CONSUMPTION_REPORT, d, d.condominium.id, `Consumo por unidade · ${d.condominium.name}`);
  }

  @OnEvent(Events.BILLING_CLOSED, { async: true })
  onBillingClosed(d: { condominium: { id: string; name: string }; reference: string }) {
    return this.dispatch(Events.BILLING_CLOSED, d, d.condominium.id, `Cobrança individual ${d.reference} · ${d.condominium.name}`);
  }

  @OnEvent(Events.DEVICE_STATUS_CHANGED, { async: true })
  onDeviceStatus(e: DeviceStatusEvent) {
    return this.dispatch(Events.DEVICE_STATUS_CHANGED, e);
  }

  private async dispatch(type: string, data: unknown, condominiumId: string | null = null, subject?: string): Promise<void> {
    // Evento sem empresa definida nunca é entregue (evita mandar dados para assinaturas de outra empresa).
    if (!currentTenantId()) {
      this.logger.warn(`Evento ${type} sem empresa definida: não enviado`);
      return;
    }
    const subs = await this.repo
      .createQueryBuilder('s')
      .addSelect('s.secret')
      .where('s.enabled = true AND :type = ANY(s.events)', { type })
      .getMany();
    if (!subs.length) return;
    const body = JSON.stringify({ id: randomUUID(), type, createdAt: new Date().toISOString(), data });
    await Promise.allSettled(subs.map((s) => this.deliver(s, type, body, condominiumId, subject)));
  }

  private async deliver(sub: WebhookSubscription, type: string, body: string, condominiumId: string | null, subject?: string): Promise<void> {
    const signature = 'sha256=' + createHmac('sha256', sub.secret).update(body).digest('hex');
    let lastStatus = '';
    for (const delay of RETRIES) {
      if (delay) await new Promise((r) => setTimeout(r, delay));
      try {
        const res = await axios.post(sub.url, body, {
          timeout: 10000,
          headers: { 'Content-Type': 'application/json', 'X-SigmaPi-Event': type, 'X-SigmaPi-Signature': signature },
          validateStatus: () => true,
        });
        lastStatus = `HTTP ${res.status}`;
        if (res.status < 300) break;
      } catch (err) {
        lastStatus = err instanceof Error ? err.message.slice(0, 100) : 'erro';
      }
    }
    if (!lastStatus.startsWith('HTTP 2')) this.logger.warn(`Webhook ${sub.name} falhou: ${lastStatus}`);
    await this.repo.update(sub.id, { lastStatus, lastDeliveryAt: new Date() });
    // Leituras são frequentes demais para o histórico; o resto fica registrado.
    if (type !== Events.READINGS_INGESTED) {
      const ok = lastStatus.startsWith('HTTP 2');
      await this.log
        .record({ channel: 'webhook', kind: type, recipient: sub.url, recipientName: sub.name, subject: subject ?? type, status: ok ? 'sent' : 'failed', detail: ok ? null : lastStatus, condominiumId })
        .catch(() => undefined);
    }
  }
}
