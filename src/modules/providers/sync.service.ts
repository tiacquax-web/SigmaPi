import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SchedulerRegistry } from '@nestjs/schedule';
import { CronJob } from 'cron';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { withClusterLock } from '../../common/utils/cluster-lock.js';
import { DevicesService } from '../devices/devices.service.js';
import { IngestionService } from '../readings/ingestion.service.js';
import { ProviderConnection } from './entities/provider-connection.entity.js';
import { ProviderRegistry } from './provider-registry.service.js';
import { ProvidersService } from './providers.service.js';
import { runWithTenant } from '../../common/tenancy/tenant-context.js';
import { ProviderAlarmsService } from './provider-alarms.service.js';
import { ProviderHealth } from './provider-adapter.interface.js';
import { ProviderRateLimitError } from './adapters/tim/spc-client.js';
import { ReservoirsService } from '../reservoirs/reservoirs.service.js';

/**
 * Coleta periódica (pull) de todos os provedores habilitados.
 * Cada conexão é sincronizada de forma independente: a falha de uma não para as outras.
 */
@Injectable()
export class SyncService implements OnApplicationBootstrap {
  private readonly logger = new Logger(SyncService.name);
  private readonly running = new Set<string>();

  constructor(
    private readonly config: ConfigService,
    private readonly scheduler: SchedulerRegistry,
    private readonly providers: ProvidersService,
    private readonly registry: ProviderRegistry,
    private readonly devices: DevicesService,
    private readonly ingestion: IngestionService,
    private readonly alarms: ProviderAlarmsService,
    private readonly reservoirs: ReservoirsService,
    @InjectDataSource() private readonly db: DataSource,
  ) {}

  onApplicationBootstrap(): void {
    const cron = this.config.get<string>('sync.cron') ?? '*/1 * * * *';
    const job = CronJob.from({ cronTime: cron, onTick: () => void this.syncAll(), start: true });
    this.scheduler.addCronJob('provider-sync', job);
    this.logger.log(`Sincronização de provedores agendada: "${cron}"`);
  }

  async syncAll(): Promise<void> {
    // Com várias réplicas, só uma executa a coleta de cada rodada.
    await withClusterLock(this.db, 'sigmapi:provider-sync', async () => {
      const now = Date.now();
      // Respeita o intervalo mínimo de cada conexão e a espera após erros.
      const connections = (await this.providers.listEnabledWithSecrets()).filter(
        (c) => !c.nextSyncAt || c.nextSyncAt.getTime() <= now,
      );
      await Promise.allSettled(connections.map((c) => this.syncConnection(c)));
    });
  }

  async syncById(id: string): Promise<SyncSummary> {
    return this.syncConnection(await this.providers.loadWithSecrets(id));
  }

  private syncConnection(conn: ProviderConnection): Promise<SyncSummary> {
    return runWithTenant(conn.tenantId, () => this.syncInTenant(conn));
  }

  private async syncInTenant(conn: ProviderConnection): Promise<SyncSummary> {
    const empty: SyncSummary = { devices: 0, readings: 0, alarms: 0 };
    if (this.running.has(conn.id)) return empty;
    const adapter = this.registry.get(conn.providerCode);
    if (!adapter.capabilities.pull) return empty;
    const ctx = this.providers.buildContext(conn);
    if (adapter.shouldPull && !adapter.shouldPull(ctx)) return empty;
    this.running.add(conn.id);
    const interval = adapter.pollIntervalMinutes?.(ctx);
    try {
      let summary: SyncSummary;
      let newest: Date | null = conn.syncCursor;
      let health: ProviderHealth | undefined;
      if (adapter.collect) {
        const r = await adapter.collect(ctx, { since: conn.syncCursor, lastSyncAt: conn.lastSyncAt });
        await this.devices.upsertFromProvider(conn.id, r.devices);
        // Reservatórios antes das leituras, para as regras já acharem o reservatório novo.
        if (r.reservoirs?.length) await this.reservoirs.syncFromProvider(conn.id, conn.providerCode, r.reservoirs);
        const inserted = await this.ingestion.ingest(conn.id, r.readings);
        const alarms = await this.alarms.ingest(conn.id, r.alarms, { oncePerOccurrence: true });
        newest = r.readings.reduce<Date | null>((acc, x) => (!acc || x.time > acc ? x.time : acc), conn.syncCursor);
        health = r.health;
        summary = {
          devices: new Set(r.devices.map((d) => d.externalId)).size,
          readings: inserted,
          alarms,
          requests: r.requests,
          ...(r.warnings ? { warnings: r.warnings } : {}),
          ...(health ? { health } : {}),
        };
      } else {
        const devices = await adapter.listDevices(ctx);
        await this.devices.upsertFromProvider(conn.id, devices);
        const readings = await adapter.fetchReadings(ctx, conn.syncCursor);
        const inserted = await this.ingestion.ingest(conn.id, readings);
        newest = readings.reduce<Date | null>((acc, r) => (!acc || r.time > acc ? r.time : acc), conn.syncCursor);
        summary = { devices: devices.length, readings: inserted, alarms: 0 };
      }

      await this.providers.markSync(conn.id, {
        lastSyncAt: new Date(),
        syncCursor: newest,
        lastError: null,
        failureCount: 0,
        nextSyncAt: interval ? new Date(Date.now() + interval * 60_000) : null,
        ...(health ? { health } : {}),
      });
      return summary;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`Falha ao sincronizar ${conn.name} (${conn.providerCode}): ${message}`);
      const failures = (conn.failureCount ?? 0) + 1;
      // Espera crescente após falhas seguidas (2, 4, 8... vezes o intervalo, até 6 h), ou o que o provedor pediu.
      const backoffMs = interval ? Math.min(interval * 2 ** Math.min(failures, 8), 360) * 60_000 : 0;
      const nextSyncAt =
        err instanceof ProviderRateLimitError ? err.retryAt : backoffMs ? new Date(Date.now() + backoffMs) : null;
      // Para provedores com saúde monitorada, a falha da consulta também aparece no quadro de saúde.
      const health: ProviderHealth | undefined = adapter.collect
        ? { status: err instanceof ProviderRateLimitError ? 'degraded' : 'down', checkedAt: new Date().toISOString(), message: message.slice(0, 500) }
        : undefined;
      await this.providers.markSync(conn.id, {
        lastError: message.slice(0, 2000),
        failureCount: failures,
        nextSyncAt,
        ...(health ? { health } : {}),
      });
      throw err;
    } finally {
      this.running.delete(conn.id);
    }
  }

  /** Consulta só o status de saúde do provedor (sem buscar dados) e guarda na conexão. */
  async checkHealth(id: string): Promise<ProviderHealth | null> {
    const conn = await this.providers.loadWithSecrets(id);
    const adapter = this.registry.get(conn.providerCode);
    if (!adapter.checkHealth) return null;
    const health = await adapter.checkHealth(this.providers.buildContext(conn));
    await this.providers.markSync(id, { health });
    return health;
  }
}

export interface SyncSummary {
  devices: number;
  readings: number;
  alarms: number;
  requests?: number;
  warnings?: string[];
  health?: ProviderHealth;
}
