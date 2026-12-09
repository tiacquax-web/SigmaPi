import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { InjectRepository } from '@nestjs/typeorm';
import axios from 'axios';
import { createHmac, randomBytes, randomUUID } from 'crypto';
import { Repository } from 'typeorm';
import { AlertEvent, DeviceStatusEvent, Events, ReadingsIngestedEvent } from '../../common/events.js';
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

  constructor(@InjectRepository(WebhookSubscription) private readonly repo: Repository<WebhookSubscription>) {}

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

  @OnEvent(Events.ALERT_OPENED, { async: true })
  onAlertOpened(e: { alert: AlertEvent }) {
    return this.dispatch(Events.ALERT_OPENED, e.alert);
  }

  @OnEvent(Events.ALERT_UPDATED, { async: true })
  onAlertUpdated(e: { alert: AlertEvent }) {
    return this.dispatch(Events.ALERT_UPDATED, e.alert);
  }

  @OnEvent(Events.DEVICE_STATUS_CHANGED, { async: true })
  onDeviceStatus(e: DeviceStatusEvent) {
    return this.dispatch(Events.DEVICE_STATUS_CHANGED, e);
  }

  private async dispatch(type: string, data: unknown): Promise<void> {
    const subs = await this.repo
      .createQueryBuilder('s')
      .addSelect('s.secret')
      .where('s.enabled = true AND :type = ANY(s.events)', { type })
      .getMany();
    if (!subs.length) return;
    const body = JSON.stringify({ id: randomUUID(), type, createdAt: new Date().toISOString(), data });
    await Promise.allSettled(subs.map((s) => this.deliver(s, type, body)));
  }

  private async deliver(sub: WebhookSubscription, type: string, body: string): Promise<void> {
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
  }
}
