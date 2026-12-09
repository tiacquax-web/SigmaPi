import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { AlertCondition } from '../../common/enums.js';
import { Events, ReadingsIngestedEvent } from '../../common/events.js';
import { withClusterLock } from '../../common/utils/cluster-lock.js';
import { DevicesService } from '../devices/devices.service.js';
import { describe, matches } from './alert-condition.js';
import { AlertsService } from './alerts.service.js';
import { AlertRule } from './entities/alert-rule.entity.js';

/**
 * Motor de alertas.
 * - Avalia cada lote de leituras assim que chega (tempo real).
 * - A cada minuto verifica dispositivos sem comunicação (regras `no_data`)
 *   e marca como offline quem está silencioso há mais de 30 minutos.
 */
@Injectable()
export class AlertEvaluatorService {
  private readonly logger = new Logger(AlertEvaluatorService.name);

  constructor(
    private readonly alerts: AlertsService,
    private readonly devices: DevicesService,
    @InjectDataSource() private readonly db: DataSource,
  ) {}

  @OnEvent(Events.READINGS_INGESTED, { async: true })
  async onReadings(event: ReadingsIngestedEvent): Promise<void> {
    const rules = (await this.alerts.enabledRules()).filter((r) => r.condition !== AlertCondition.NO_DATA);
    if (!rules.length) return;
    const devices = await this.devices.findByIds([...new Set(event.readings.map((r) => r.deviceId))]);
    const kindById = new Map(devices.map((d) => [d.id, d.kind]));

    // Só a leitura mais recente de cada dispositivo/métrica importa para o estado do alerta.
    const latest = new Map<string, (typeof event.readings)[number]>();
    for (const r of event.readings) {
      const key = `${r.deviceId}:${r.metric}`;
      const prev = latest.get(key);
      if (!prev || prev.time < r.time) latest.set(key, r);
    }

    for (const reading of latest.values()) {
      for (const rule of rules) {
        if (rule.metric !== reading.metric) continue;
        if (rule.deviceId && rule.deviceId !== reading.deviceId) continue;
        if (!rule.deviceId && rule.deviceKind && rule.deviceKind !== kindById.get(reading.deviceId)) continue;
        try {
          await this.apply(rule, reading.deviceId, reading.value, reading.time);
        } catch (err) {
          this.logger.error(`Erro ao avaliar regra ${rule.id}: ${err}`);
        }
      }
    }
  }

  private async apply(rule: AlertRule, deviceId: string, value: number, at: Date): Promise<void> {
    const triggered = matches(rule.condition, value, rule.threshold);
    const active = await this.alerts.findActive(rule.id, deviceId);
    if (triggered && !active) {
      await this.alerts.open(rule, deviceId, value, `${rule.name}: ${rule.metric} = ${value} (${describe(rule.condition, rule.threshold)})`, at);
    } else if (!triggered && active && rule.autoResolve) {
      await this.alerts.resolve(active.id);
    }
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async checkNoData(): Promise<void> {
    await withClusterLock(this.db, 'sigmapi:no-data-check', () => this.runNoDataCheck());
  }

  private async runNoDataCheck(): Promise<void> {
    await this.devices.markStaleOffline(30 * 60 * 1000);
    const rules = (await this.alerts.enabledRules()).filter((r) => r.condition === AlertCondition.NO_DATA);
    for (const rule of rules) {
      const rows: { id: string; last_seen_at: Date | null }[] = await this.db.query(
        `SELECT id, last_seen_at FROM devices
          WHERE ($1::uuid IS NULL OR id = $1) AND ($2::text IS NULL OR kind = $2)`,
        [rule.deviceId, rule.deviceId ? null : rule.deviceKind],
      );
      const now = Date.now();
      for (const d of rows) {
        const silentSec = d.last_seen_at ? (now - new Date(d.last_seen_at).getTime()) / 1000 : Infinity;
        const triggered = silentSec > rule.threshold;
        const active = await this.alerts.findActive(rule.id, d.id);
        if (triggered && !active) {
          await this.alerts.open(rule, d.id, null, `${rule.name}: ${describe(rule.condition, rule.threshold)}`, new Date());
        } else if (!triggered && active && rule.autoResolve) {
          await this.alerts.resolve(active.id);
        }
      }
    }
  }
}
