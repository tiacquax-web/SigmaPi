import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SchedulerRegistry } from '@nestjs/schedule';
import { InjectDataSource } from '@nestjs/typeorm';
import { CronJob } from 'cron';
import { DataSource } from 'typeorm';
import { Metrics } from '../../../common/enums.js';
import { runWithTenant } from '../../../common/tenancy/tenant-context.js';
import { withClusterLock } from '../../../common/utils/cluster-lock.js';
import { acquaxClient, AcquaxSettings } from '../adapters/acquax.adapter.js';
import { ProviderConnection } from '../entities/provider-connection.entity.js';
import { ProviderHealth } from '../provider-adapter.interface.js';
import { ProvidersService } from '../providers.service.js';
import { AcquaxError, AcquaxResponse } from './acquax-client.js';
import { buildReservoirReadings, chunk, ReadingRow, ReservoirForExport } from './acquax-mapper.js';

export interface AcquaxExportSummary {
  reservoirs: number;
  sent: number;
  created: number;
  duplicates: number;
  refused: number;
  requests: number;
  errors: string[];
}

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
