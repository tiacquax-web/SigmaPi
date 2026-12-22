import { Injectable, Logger } from '@nestjs/common';
import { forEachTenant } from '../../common/tenancy/tenant-db.js';
import { OnEvent } from '@nestjs/event-emitter';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, In } from 'typeorm';
import { AlertCondition, DeviceKind, Metrics } from '../../common/enums.js';
import { Events, ReadingsIngestedEvent } from '../../common/events.js';
import { withClusterLock } from '../../common/utils/cluster-lock.js';
import { APP_TIMEZONE } from '../../common/utils/timezone.js';
import { startOfLocalDay } from '../../common/utils/zoned.js';
import { CondominiumsService } from '../condominiums/condominiums.service.js';
import { ConsumptionService } from '../reports/consumption.service.js';
import { DevicesService } from '../devices/devices.service.js';
import { Reservoir } from '../reservoirs/entities/reservoir.entity.js';
import { ReservoirsService } from '../reservoirs/reservoirs.service.js';
import { describe, matches } from './alert-condition.js';
import { reservoirReadings } from './reservoir-band.js';
import { AlertsService } from './alerts.service.js';
import { AlertRule } from './entities/alert-rule.entity.js';

const CONSUMPTION_METRICS = new Set<string>([Metrics.CONSUMPTION_TODAY, Metrics.CONDO_CONSUMPTION_TODAY]);
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const unitLabel = (u: string) => (u === 'm3' ? 'm³' : u);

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
    private readonly condos: CondominiumsService,
    private readonly consumption: ConsumptionService,
    @InjectDataSource() private readonly db: DataSource,
  ) {}

  /** Dispositivos de cada condomínio citado pelas regras (para regras com alcance de condomínio). */
  private async condoScopes(rules: AlertRule[]) {
    const ids = [...new Set(rules.map((r) => r.condominiumId).filter((x): x is string => !!x))];
    const sets = await Promise.all(ids.map(async (id) => [id, new Set(await this.condos.deviceIds(id))] as const));
    return new Map(sets);
  }

  @OnEvent(Events.READINGS_INGESTED, { async: true })
  async onReadings(event: ReadingsIngestedEvent): Promise<void> {
    const rules = (await this.alerts.enabledRules()).filter((r) => r.condition !== AlertCondition.NO_DATA && !CONSUMPTION_METRICS.has(r.metric) && r.metric !== Metrics.PATTERN_SCORE);
    if (!rules.length) return;
    const scopes = await this.condoScopes(rules);
    const devices = await this.devices.findByIds([...new Set(event.readings.map((r) => r.deviceId))]);
    const kindById = new Map(devices.map((d) => [d.id, d.kind]));

    // Só a leitura mais recente de cada dispositivo/métrica importa para o estado do alerta.
    const latest = new Map<string, (typeof event.readings)[number]>();
    for (const r of event.readings) {
      const key = `${r.deviceId}:${r.metric}`;
      const prev = latest.get(key);
      if (!prev || prev.time < r.time) latest.set(key, r);
    }

    // Reservatórios: nível em % calculado pelo cadastro (sensor que só manda cm) e a faixa do nível
    // pelas faixas do próprio reservatório, para regras como "abaixo do mínimo do reservatório".
    const messages = new Map<string, string>();
    const reservoirDeviceIds = devices.filter((d) => d.kind === DeviceKind.RESERVOIR).map((d) => d.id);
    if (reservoirDeviceIds.length && rules.some((r) => r.metric === Metrics.LEVEL_PERCENT || r.metric === Metrics.RESERVOIR_BAND)) {
      const reservoirs = await this.db.getRepository(Reservoir).find({ where: { deviceId: In(reservoirDeviceIds) } });
      for (const res of reservoirs) {
        const own = [...latest.values()].filter((r) => r.deviceId === res.deviceId).map((r) => ({ ...r, unit: r.unit ?? null }));
        const state = ReservoirsService.computeState(res, own);
        for (const extra of reservoirReadings(res, state, own)) {
          latest.set(`${extra.reading.deviceId}:${extra.reading.metric}`, extra.reading);
          if (extra.message) messages.set(`${extra.reading.deviceId}:${extra.reading.metric}`, extra.message);
        }
      }
    }

    for (const reading of latest.values()) {
      for (const rule of rules) {
        if (rule.metric !== reading.metric) continue;
        if (rule.deviceId && rule.deviceId !== reading.deviceId) continue;
        if (!rule.deviceId && rule.deviceKind && rule.deviceKind !== kindById.get(reading.deviceId)) continue;
        if (rule.condominiumId && !scopes.get(rule.condominiumId)?.has(reading.deviceId)) continue;
        try {
          const msg = messages.get(`${reading.deviceId}:${reading.metric}`);
          await this.apply(rule, reading.deviceId, reading.value, reading.time, msg ? `${rule.name}: ${msg}` : undefined);
        } catch (err) {
          this.logger.error(`Erro ao avaliar regra ${rule.id}: ${err}`);
        }
      }
    }
  }

  private async apply(rule: AlertRule, deviceId: string | null, value: number, at: Date, message?: string): Promise<void> {
    const triggered = matches(rule.condition, value, rule.threshold);
    const active = await this.alerts.findActive(rule.id, deviceId, rule.condominiumId);
    if (triggered && !active) {
      await this.alerts.open(rule, deviceId, value, message ?? `${rule.name}: ${rule.metric} = ${value} (${describe(rule.condition, rule.threshold)})`, at);
    } else if (!triggered && active && rule.autoResolve) {
      await this.alerts.resolve(active.id);
    }
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async checkNoData(): Promise<void> {
    await withClusterLock(this.db, 'sigmapi:no-data-check', () => forEachTenant(this.db, () => this.runNoDataCheck(), this.logger));
  }

  private async runNoDataCheck(): Promise<void> {
    await this.devices.markStaleOffline(30 * 60 * 1000);
    const rules = (await this.alerts.enabledRules()).filter((r) => r.condition === AlertCondition.NO_DATA && r.metric !== Metrics.PATTERN_SCORE);
    const scopes = await this.condoScopes(rules);
    for (const rule of rules) {
      const rows: { id: string; last_seen_at: Date | null }[] = await this.db.query(
        // Aparelho retirado numa troca de medidor e sem novo uso não conta como "sem comunicação".
        `SELECT id, last_seen_at FROM devices d
          WHERE ($1::uuid IS NULL OR id = $1) AND ($2::text IS NULL OR kind = $2)
            AND (NOT EXISTS (SELECT 1 FROM meter_replacements s WHERE s.old_device_id = d.id)
                 OR EXISTS (SELECT 1 FROM meters m WHERE m.device_id = d.id)
                 OR EXISTS (SELECT 1 FROM reservoirs r WHERE r.device_id = d.id))
            -- Medidor lido em campo não transmite: ficar sem leitura é normal.
            AND connection_id NOT IN (SELECT id FROM provider_connections WHERE provider_code = 'field')`,
        [rule.deviceId, rule.deviceId ? null : rule.deviceKind],
      );
      const now = Date.now();
      for (const d of rows) {
        if (rule.condominiumId && !scopes.get(rule.condominiumId)?.has(d.id)) continue;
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

  /** Regras de consumo do dia: por medidor e do condomínio inteiro. */
  @Cron(CronExpression.EVERY_5_MINUTES)
  async checkConsumption(): Promise<void> {
    await withClusterLock(this.db, 'sigmapi:consumption-rules', () => forEachTenant(this.db, () => this.runConsumptionCheck(), this.logger));
  }

  async runConsumptionCheck(now = new Date()): Promise<void> {
    const rules = (await this.alerts.enabledRules()).filter((r) => CONSUMPTION_METRICS.has(r.metric) && r.condition !== AlertCondition.NO_DATA);
    if (!rules.length) return;
    const meters: { id: string; device_id: string; code: string; utility: string; unit: string; multiplier: number; main_meter: boolean; condominium_id: string | null; unit_label: string | null }[] =
      await this.db.query(
        `SELECT m.id, m.device_id, m.code, m.utility, m.unit, m.multiplier, u.condominium_id,
                COALESCE(m.settings->>'mainMeter', 'false') = 'true' AS main_meter,
                CASE WHEN u.id IS NULL THEN NULL WHEN u.block = '' THEN u.number ELSE u.block || ' · ' || u.number END AS unit_label
           FROM meters m LEFT JOIN units u ON u.id = m.unit_id
          WHERE m.active AND m.device_id IS NOT NULL`,
      );
    if (!meters.length) return;
    const from = startOfLocalDay(now, APP_TIMEZONE, 0);
    const raw = await this.consumption.totals(meters.map((m) => m.device_id), from, now);
    const today = new Map(meters.map((m) => [m.device_id, r3((raw.get(m.device_id) ?? 0) * (m.multiplier ?? 1))]));

    for (const rule of rules) {
      try {
        if (rule.metric === Metrics.CONDO_CONSUMPTION_TODAY) {
          if (!rule.condominiumId) continue;
          const all = meters.filter((m) => m.condominium_id === rule.condominiumId && m.utility === 'water');
          // O medidor geral já inclui as unidades: só entra na conta se for o único cadastrado.
          const units = all.filter((m) => !m.main_meter);
          const list = units.length ? units : all;
          const total = r3(list.reduce((n, m) => n + (today.get(m.device_id) ?? 0), 0));
          await this.apply(rule, null, total, now, `${rule.name}: o condomínio consumiu ${total} m³ hoje (${describe(rule.condition, rule.threshold)})`);
          continue;
        }
        const list = meters.filter((m) => (!rule.deviceId || m.device_id === rule.deviceId) && (!rule.condominiumId || m.condominium_id === rule.condominiumId));
        for (const m of list) {
          const v = today.get(m.device_id) ?? 0;
          const who = m.unit_label ? `Unidade ${m.unit_label}` : `Medidor ${m.code}`;
          await this.apply(rule, m.device_id, v, now, `${rule.name}: ${who} consumiu ${v} ${unitLabel(m.unit)} hoje (${describe(rule.condition, rule.threshold)})`);
        }
      } catch (err) {
        this.logger.error(`Erro ao avaliar regra de consumo ${rule.id}: ${err}`);
      }
    }
  }
}
