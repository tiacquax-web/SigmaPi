import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { ConfigService } from '@nestjs/config';
import { SchedulerRegistry } from '@nestjs/schedule';
import { InjectDataSource } from '@nestjs/typeorm';
import { CronJob } from 'cron';
import { DataSource } from 'typeorm';
import { Metrics } from '../../../common/enums.js';
import { AlertEvent, Events } from '../../../common/events.js';
import { APP_TIMEZONE } from '../../../common/utils/timezone.js';
import { runWithTenant } from '../../../common/tenancy/tenant-context.js';
import { withClusterLock } from '../../../common/utils/cluster-lock.js';
import { acquaxClient, AcquaxSettings } from '../adapters/acquax.adapter.js';
import { ProviderConnection } from '../entities/provider-connection.entity.js';
import { ProviderHealth } from '../provider-adapter.interface.js';
import { ProvidersService } from '../providers.service.js';
import { AcquaxError, AcquaxResponse } from './acquax-client.js';
import {
  acquaxAlertCode,
  AcquaxMeterReading,
  buildMeterReadings,
  buildReservoirReadings,
  chunk,
  MeterForExport,
  ReadingRow,
  ReservoirForExport,
  toBrasiliaIso,
} from './acquax-mapper.js';

export interface AcquaxExportSummary {
  reservoirs: number;
  sent: number;
  created: number;
  duplicates: number;
  refused: number;
  requests: number;
  errors: string[];
}

export interface MeterExportSummary {
  at: string;
  meters: number;
  sent: number;
  created: number;
  duplicates: number;
  refused: number;
  errors: string[];
}

const condoIds = (c: ProviderConnection) => ((c.settings as AcquaxSettings | null)?.meters?.condominiumIds ?? []).filter(Boolean);

/** Na primeira vez, manda as últimas 24 h; depois, só o que chegou desde o último envio. */
const FIRST_RUN_HOURS = 24;
/** Leituras lidas do banco por rodada (o resto vai na rodada seguinte). */
const MAX_ROWS_PER_RUN = 20_000;
const METRICS = [Metrics.LEVEL_CM, Metrics.LEVEL_PERCENT, Metrics.TEMPERATURE, Metrics.BATTERY, Metrics.SIGNAL];

/**
 * Envia ao AcquaX Control o nível dos reservatórios a cada 5 minutos (POST /telemetry/reservoirs).
 * O cursor é o received_at da última leitura enviada (syncCursor da conexão), assim leituras que
 * chegam atrasadas também vão. O AcquaX ignora repetidas, então reenviar é seguro.
 */
@Injectable()
export class AcquaxExportService implements OnApplicationBootstrap {
  private readonly logger = new Logger(AcquaxExportService.name);
  private readonly running = new Set<string>();

  constructor(
    private readonly config: ConfigService,
    private readonly scheduler: SchedulerRegistry,
    private readonly providers: ProvidersService,
    @InjectDataSource() private readonly db: DataSource,
  ) {}

  onApplicationBootstrap(): void {
    const cron = this.config.get<string>('acquax.reservoirCron') ?? '*/5 * * * *';
    const job = CronJob.from({ cronTime: cron, onTick: () => void this.runAll(), start: true });
    this.scheduler.addCronJob('acquax-reservoirs', job);
    const meterCron = this.config.get<string>('acquax.meterCron') ?? '0 7,19 * * *';
    const meters = CronJob.from({ cronTime: meterCron, timeZone: APP_TIMEZONE, onTick: () => void this.runMetersAll(), start: true });
    this.scheduler.addCronJob('acquax-meters', meters);
  }

  async runAll(): Promise<void> {
    await withClusterLock(this.db, 'sigmapi:acquax-export', async () => {
      const conns = (await this.providers.listEnabledWithSecrets()).filter((c) => c.providerCode === 'acquax');
      await Promise.allSettled(conns.map((c) => this.run(c)));
    });
  }

  async runById(id: string): Promise<AcquaxExportSummary> {
    return this.run(await this.providers.loadWithSecrets(id), true);
  }

  async runMetersAll(): Promise<void> {
    await withClusterLock(this.db, 'sigmapi:acquax-meters', async () => {
      const conns = (await this.providers.listEnabledWithSecrets()).filter((c) => c.providerCode === 'acquax' && condoIds(c).length);
      await Promise.allSettled(conns.map((c) => runWithTenant(c.tenantId, () => this.exportMeters(c))));
    });
  }

  async runMetersById(id: string): Promise<MeterExportSummary> {
    const conn = await this.providers.loadWithSecrets(id);
    return runWithTenant(conn.tenantId, () => this.exportMeters(conn));
  }

  /**
   * Medidores dos condomínios ligados: a leitura acumulada de cada hora desde o último envio.
   * Roda às 7h e 19h (hora de Brasília).
   */
  private async exportMeters(conn: ProviderConnection): Promise<MeterExportSummary> {
    const s: MeterExportSummary = { at: new Date().toISOString(), meters: 0, sent: 0, created: 0, duplicates: 0, refused: 0, errors: [] };
    const condos = condoIds(conn);
    if (!condos.length) return s;
    const key = `meters:${conn.id}`;
    if (this.running.has(key)) return s;
    this.running.add(key);
    try {
      const meters = [...(await this.metersOf(condos)), ...(await this.retiredMetersOf(condos))];
      s.meters = meters.length;
      const settings = (conn.settings ?? {}) as AcquaxSettings;
      let cursor = settings.metersCursor ? new Date(settings.metersCursor) : new Date(Date.now() - FIRST_RUN_HOURS * 3600_000);
      const client = acquaxClient(this.providers.buildContext(conn));
      for (let round = 0; meters.length && round < 20; round++) {
        const raw: Record<string, any>[] = await this.db.query(
          `SELECT device_id, time, metric, value, unit, received_at
             FROM readings
            WHERE device_id IN (SELECT id FROM devices) AND device_id = ANY($1::uuid[])
              AND metric = $2 AND received_at > $3
            ORDER BY received_at ASC
            LIMIT ${MAX_ROWS_PER_RUN}`,
          [meters.map((m) => m.deviceId), Metrics.VOLUME, cursor],
        );
        if (!raw.length) break;
        const rows: ReadingRow[] = raw.map((r) => ({ deviceId: r.device_id, time: new Date(r.time), metric: r.metric, value: Number(r.value), unit: r.unit }));
        for (const part of chunk(buildMeterReadings(meters, rows))) {
          const { body } = await client.post('/telemetry/meters', { readings: part });
          this.addMeterResult(s, part, body);
        }
        // Só anda depois de o AcquaX aceitar: em falha, o mesmo período vai de novo.
        cursor = new Date(raw[raw.length - 1].received_at);
        await this.providers.patchSettings(conn.id, { metersCursor: cursor.toISOString() });
        if (raw.length < MAX_ROWS_PER_RUN) break;
      }
      await this.providers.patchSettings(conn.id, { metersLast: s });
      this.logger.log(`AcquaX medidores (${conn.name}): ${s.sent} leituras de ${s.meters} medidores, ${s.created} gravadas, ${s.refused} recusadas`);
      return s;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`Falha ao enviar medidores ao AcquaX (${conn.name}): ${message}`);
      await this.providers.patchSettings(conn.id, { metersLast: { ...s, error: message.slice(0, 500) } });
      throw err;
    } finally {
      this.running.delete(key);
    }
  }

  /**
   * Alerta de um medidor de condomínio ligado vai na hora, junto com a última leitura conhecida
   * até o momento do alerta (a API do AcquaX só recebe alarme dentro de uma leitura). O AcquaX
   * avisa e manda o e-mail.
   */
  @OnEvent(Events.ALERT_OPENED, { async: true })
  async onAlertOpened(e: { alert: AlertEvent; rule?: { metric?: string; condition?: string } | null }): Promise<void> {
    const alert = e.alert;
    if (!alert.deviceId) return;
    try {
      const conns = (await this.providers.findAll()).filter((c) => c.enabled && c.providerCode === 'acquax' && condoIds(c).length);
      for (const c of conns) {
        const meter = (await this.metersOf(condoIds(c), alert.deviceId))[0];
        if (!meter) continue;
        const [last] = await this.db.query(
          `SELECT value FROM readings
            WHERE device_id IN (SELECT id FROM devices) AND device_id = $1 AND metric = $2 AND time <= $3
            ORDER BY time DESC LIMIT 1`,
          [meter.deviceId, Metrics.VOLUME, alert.triggeredAt],
        );
        if (!last) continue;
        const item: AcquaxMeterReading = {
          serialNumber: meter.serialNumber,
          reading: Math.round(Number(last.value) * (meter.multiplier || 1) * 1000) / 1000,
          readAt: toBrasiliaIso(new Date(alert.triggeredAt)),
          alerts: [acquaxAlertCode({ code: alert.code, message: alert.message, ruleMetric: e.rule?.metric, ruleCondition: e.rule?.condition })],
        };
        const conn = await this.providers.loadWithSecrets(c.id);
        const { body } = await acquaxClient(this.providers.buildContext(conn)).post('/telemetry/meters', { readings: [item] });
        await this.providers.patchSettings(c.id, {
          alertsLast: { at: new Date().toISOString(), serialNumber: item.serialNumber, alerts: item.alerts, created: body.created ?? 0, errors: (body.errors ?? []).map((x) => x.message ?? x.error ?? '').filter(Boolean) },
        });
      }
    } catch (err) {
      this.logger.error(`Falha ao enviar alerta ao AcquaX: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** Medidores de água e gás (energia não vai) dos condomínios, com o número de série do dispositivo. */
  private async metersOf(condos: string[], deviceId?: string): Promise<MeterForExport[]> {
    const rows: Record<string, any>[] = await this.db.query(
      `SELECT m.device_id, d.external_id, m.multiplier
         FROM meters m
         JOIN units u ON u.id = m.unit_id
         JOIN devices d ON d.id = m.device_id
        WHERE m.active AND m.utility IN ('water', 'gas') AND u.condominium_id = ANY($1::uuid[])
          ${deviceId ? 'AND m.device_id = $2' : ''}`,
      deviceId ? [condos, deviceId] : [condos],
    );
    return rows.map((r) => ({ deviceId: r.device_id, serialNumber: String(r.external_id), multiplier: Number(r.multiplier ?? 1) || 1 }));
  }

  /** Medidores retirados há pouco: as últimas leituras deles, até a troca, ainda precisam ir. */
  private async retiredMetersOf(condos: string[]): Promise<MeterForExport[]> {
    const rows: Record<string, any>[] = await this.db.query(
      `SELECT DISTINCT ON (s.old_device_id) s.old_device_id, d.external_id, s.old_multiplier, s.replaced_at
         FROM meter_replacements s
         JOIN meters m ON m.id = s.meter_id
         JOIN units u ON u.id = m.unit_id
         JOIN devices d ON d.id = s.old_device_id
        WHERE m.utility IN ('water', 'gas') AND u.condominium_id = ANY($1::uuid[]) AND s.replaced_at > now() - interval '7 days'
          AND NOT EXISTS (SELECT 1 FROM meters x WHERE x.device_id = s.old_device_id)
        ORDER BY s.old_device_id, s.replaced_at DESC`,
      [condos],
    );
    return rows.map((r) => ({ deviceId: r.old_device_id, serialNumber: String(r.external_id), multiplier: Number(r.old_multiplier) || 1, until: new Date(r.replaced_at) }));
  }

  private addMeterResult(s: MeterExportSummary, part: AcquaxMeterReading[], body: AcquaxResponse) {
    s.sent += part.length;
    s.created += body.created ?? 0;
    s.duplicates += body.duplicates ?? 0;
    for (const e of body.errors ?? []) {
      s.refused++;
      const who = typeof e.index === 'number' ? part[e.index]?.serialNumber : undefined;
      const msg = `${who ? `${who}: ` : ''}${e.message ?? e.error ?? JSON.stringify(e)}`;
      if (s.errors.length < 10 && !s.errors.includes(msg)) s.errors.push(msg);
    }
  }

  private run(conn: ProviderConnection, manual = false): Promise<AcquaxExportSummary> {
    return runWithTenant(conn.tenantId, () => this.exportReservoirs(conn, manual));
  }

  private async exportReservoirs(conn: ProviderConnection, manual: boolean): Promise<AcquaxExportSummary> {
    const summary: AcquaxExportSummary = { reservoirs: 0, sent: 0, created: 0, duplicates: 0, refused: 0, requests: 0, errors: [] };
    const settings = (conn.settings ?? {}) as AcquaxSettings;
    if (settings.reservoirs?.enabled === false || this.running.has(conn.id)) return summary;
    this.running.add(conn.id);
    try {
      const reservoirs: ReservoirForExport[] = (
        await this.db.query(
          `SELECT r.id, r.name, r.device_id, d.name AS device_name, r.height_cm, r.settings
             FROM reservoirs r JOIN devices d ON d.id = r.device_id
            WHERE r.active AND r.device_id IS NOT NULL`,
        )
      ).map((r: Record<string, any>) => ({
        id: r.id,
        name: r.name,
        deviceId: r.device_id,
        deviceName: r.device_name,
        heightCm: r.height_cm !== null ? Number(r.height_cm) : null,
        settings: r.settings,
      }));
      summary.reservoirs = reservoirs.length;
      const since = conn.syncCursor ?? new Date(Date.now() - FIRST_RUN_HOURS * 3600_000);
      let newest: Date | null = null;
      if (reservoirs.length) {
        const raw: Record<string, any>[] = await this.db.query(
          `SELECT device_id, time, metric, value, unit, received_at
             FROM readings
            WHERE device_id IN (SELECT id FROM devices) AND device_id = ANY($1::uuid[])
              AND metric = ANY($2::text[]) AND received_at > $3
            ORDER BY received_at ASC
            LIMIT ${MAX_ROWS_PER_RUN}`,
          [reservoirs.map((r) => r.deviceId), METRICS, since],
        );
        const rows: ReadingRow[] = raw.map((r) => ({ deviceId: r.device_id, time: new Date(r.time), metric: r.metric, value: Number(r.value), unit: r.unit }));
        newest = raw.length ? new Date(raw[raw.length - 1].received_at) : null;
        const items = buildReservoirReadings(reservoirs, rows);
        const client = acquaxClient(this.providers.buildContext(conn));
        for (const part of chunk(items)) {
          summary.requests++;
          const { body } = await client.post('/telemetry/reservoirs', { readings: part });
          this.addResult(summary, part, body);
        }
      }
      const note = this.note(summary);
      await this.providers.markSync(conn.id, {
        lastSyncAt: new Date(),
        ...(newest ? { syncCursor: newest } : {}),
        lastError: summary.refused && !summary.created && !summary.duplicates ? note : null,
        failureCount: 0,
        health: this.health('ok', note, summary),
      });
      if (manual || summary.sent) this.logger.log(`AcquaX (${conn.name}): ${note}`);
      return summary;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`Falha ao enviar ao AcquaX (${conn.name}): ${message}`);
      // Cursor não anda: o mesmo período vai de novo na próxima rodada.
      await this.providers.markSync(conn.id, {
        lastError: message.slice(0, 2000),
        failureCount: (conn.failureCount ?? 0) + 1,
        health: this.health(err instanceof AcquaxError && !err.retry ? 'down' : 'degraded', message.slice(0, 500), summary),
      });
      throw err;
    } finally {
      this.running.delete(conn.id);
    }
  }

  private addResult(s: AcquaxExportSummary, part: { reservoirName?: string; reservoirId?: string }[], body: AcquaxResponse) {
    s.sent += part.length;
    s.created += body.created ?? 0;
    s.duplicates += body.duplicates ?? 0;
    const errors = body.errors ?? [];
    s.refused += errors.length;
    for (const e of errors) {
      const who = typeof e.index === 'number' ? (part[e.index]?.reservoirName ?? part[e.index]?.reservoirId) : undefined;
      const msg = `${who ? `${who}: ` : ''}${e.message ?? e.error ?? JSON.stringify(e)}`;
      if (s.errors.length < 10 && !s.errors.includes(msg)) s.errors.push(msg);
    }
  }

  private note(s: AcquaxExportSummary): string {
    if (!s.reservoirs) return 'Nenhum reservatório com sensor ligado para enviar.';
    if (!s.sent) return `Nada novo para enviar (${s.reservoirs} reservatório${s.reservoirs > 1 ? 's' : ''}).`;
    const base = `${s.sent} nível(is) enviado(s): ${s.created} gravado(s), ${s.duplicates} já existia(m), ${s.refused} recusado(s).`;
    return s.errors.length ? `${base} Recusas: ${s.errors.join('; ')}` : base;
  }

  private health(status: ProviderHealth['status'], message: string, s: AcquaxExportSummary): ProviderHealth {
    const at = new Date().toISOString();
    return {
      status,
      checkedAt: at,
      message,
      collect: { at, requests: s.requests, rows: s.sent, readings: s.created, units: s.reservoirs, note: null },
    };
  }
}
