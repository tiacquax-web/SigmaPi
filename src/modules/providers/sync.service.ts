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
      const connections = await this.providers.listEnabledWithSecrets();
      await Promise.allSettled(connections.map((c) => this.syncConnection(c)));
    });
  }

  async syncById(id: string): Promise<{ devices: number; readings: number }> {
    return this.syncConnection(await this.providers.loadWithSecrets(id));
  }

  private syncConnection(conn: ProviderConnection): Promise<{ devices: number; readings: number }> {
    return runWithTenant(conn.tenantId, () => this.syncInTenant(conn));
  }

  private async syncInTenant(conn: ProviderConnection): Promise<{ devices: number; readings: number }> {
    if (this.running.has(conn.id)) return { devices: 0, readings: 0 };
    const adapter = this.registry.get(conn.providerCode);
    if (!adapter.capabilities.pull) return { devices: 0, readings: 0 };
    this.running.add(conn.id);
    try {
      const ctx = this.providers.buildContext(conn);
      const devices = await adapter.listDevices(ctx);
      await this.devices.upsertFromProvider(conn.id, devices);

      const readings = await adapter.fetchReadings(ctx, conn.syncCursor);
      const inserted = await this.ingestion.ingest(conn.id, readings);
      const newest = readings.reduce<Date | null>((acc, r) => (!acc || r.time > acc ? r.time : acc), conn.syncCursor);

      await this.providers.markSync(conn.id, { lastSyncAt: new Date(), syncCursor: newest, lastError: null });
      return { devices: devices.length, readings: inserted };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`Falha ao sincronizar ${conn.name} (${conn.providerCode}): ${message}`);
      await this.providers.markSync(conn.id, { lastError: message.slice(0, 2000) });
      throw err;
    } finally {
      this.running.delete(conn.id);
    }
  }
}
