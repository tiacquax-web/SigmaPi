import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SchedulerRegistry } from '@nestjs/schedule';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { CronJob } from 'cron';
import { DataSource, Repository } from 'typeorm';
import { withClusterLock } from '../../../common/utils/cluster-lock.js';
import { ProviderAlarmsService } from '../provider-alarms.service.js';
import { DevicesService } from '../../devices/devices.service.js';
import { IngestionService } from '../../readings/ingestion.service.js';
import { HttpProviderSettings } from '../adapters/http-provider.adapter.js';
import { IngestedFile } from '../entities/ingested-file.entity.js';
import { ProviderConnection } from '../entities/provider-connection.entity.js';
import { ProviderRegistry } from '../provider-registry.service.js';
import { ProvidersService } from '../providers.service.js';
import { isSupportedFile, readTabularFile } from './file-reader.js';
import { BatchSettings } from './object-store.js';
import { createObjectStore } from './stores/index.js';
import { runWithTenant } from '../../../common/tenancy/tenant-context.js';

/**
 * Até esta data o leitor da GroupLink não entendia "19/12/2026, 11:51:02 GMT-3" e descartava as
 * leituras sem aviso. Arquivos lidos antes disso sem nenhuma leitura são processados de novo.
 */
const REPROCESS_BEFORE = new Date('2026-12-20T15:00:00Z');

export interface BatchRunSummary {
  connectionId: string;
  filesFound: number;
  filesProcessed: number;
  readingsInserted: number;
  alarms: number;
  errors: string[];
}

/**
 * Integração Batch: procura arquivos novos no bucket de cada conexão, lê (CSV/Parquet),
 * converte pelo adaptador do provedor e envia para a mesma ingestão usada por webhook e API.
 * Cada arquivo é processado uma vez (controle em `ingested_files` por caminho + etag).
 */
@Injectable()
export class BatchImportService implements OnApplicationBootstrap {
  private readonly logger = new Logger(BatchImportService.name);

  constructor(
    private readonly config: ConfigService,
    private readonly scheduler: SchedulerRegistry,
    private readonly providers: ProvidersService,
    private readonly registry: ProviderRegistry,
    private readonly devices: DevicesService,
    private readonly ingestion: IngestionService,
    private readonly alarms: ProviderAlarmsService,
    @InjectRepository(IngestedFile) private readonly files: Repository<IngestedFile>,
    @InjectDataSource() private readonly db: DataSource,
  ) {}

  onApplicationBootstrap(): void {
    const cron = this.config.get<string>('sync.batchCron') ?? '*/5 * * * *';
    const job = CronJob.from({ cronTime: cron, onTick: () => void this.runAll(), start: true });
    this.scheduler.addCronJob('batch-import', job);
    this.logger.log(`Importação Batch agendada: "${cron}"`);
  }

  async runAll(): Promise<void> {
    await withClusterLock(this.db, 'sigmapi:batch-import', async () => {
      const connections = await this.providers.listEnabledWithSecrets();
      for (const conn of connections) {
        if (!this.batchSettings(conn)) continue;
        try {
          await this.runConnection(conn);
        } catch (err) {
          this.logger.error(`Batch ${conn.name}: ${err instanceof Error ? err.message : err}`);
        }
      }
    });
  }

  async runById(id: string): Promise<BatchRunSummary> {
    const conn = await this.providers.loadWithSecrets(id);
    return (await withClusterLock(this.db, `sigmapi:batch-import:${id}`, () => this.runConnection(conn))) ?? {
      connectionId: id,
      filesFound: 0,
      filesProcessed: 0,
      readingsInserted: 0,
      alarms: 0,
      errors: ['Importação já em andamento para esta conexão'],
    };
  }

  listFiles(connectionId: string, limit = 100) {
    return this.files.find({ where: { connectionId }, order: { processedAt: 'DESC' }, take: limit });
  }

  /** Esquece um arquivo para que seja importado de novo na próxima rodada. */
  async forget(connectionId: string, fileId: string) {
    await this.files.delete({ id: fileId, connectionId });
  }

  private batchSettings(conn: ProviderConnection): BatchSettings | null {
    const adapter = this.registry.has(conn.providerCode) ? this.registry.get(conn.providerCode) : null;
    if (!adapter?.capabilities.batch || !adapter.parseBatchFile) return null;
    const batch = (conn.settings as Partial<HttpProviderSettings>).batch;
    return batch?.driver ? batch : null;
  }

  private runConnection(conn: ProviderConnection): Promise<BatchRunSummary> {
    return runWithTenant(conn.tenantId, () => this.runInTenant(conn));
  }

  private async runInTenant(conn: ProviderConnection): Promise<BatchRunSummary> {
    const settings = this.batchSettings(conn);
    const summary: BatchRunSummary = {
      connectionId: conn.id,
      filesFound: 0,
      filesProcessed: 0,
      readingsInserted: 0,
      alarms: 0,
      errors: [],
    };
    if (!settings) {
      summary.errors.push('Conexão sem settings.batch configurado ou provedor sem suporte a Batch');
      return summary;
    }
    const adapter = this.registry.get(conn.providerCode);
    const ctx = this.providers.buildContext(conn);
    const store = createObjectStore(settings, conn.credentials ?? {});

    const objects = (await store.list(settings.prefix ?? '')).filter((o) => isSupportedFile(o.key));
    summary.filesFound = objects.length;
    const done = await this.files.find({
      where: { connectionId: conn.id },
      select: { fileKey: true, etag: true, kind: true, rows: true, readingsInserted: true, error: true, processedAt: true },
    });
    // Arquivos de leitura que tinham linhas mas não geraram nenhuma leitura nem aviso foram lidos
    // por uma versão antiga do leitor: processa de novo (leituras repetidas são ignoradas).
    const retry = (f: IngestedFile) =>
      (f.kind === 'readings' || f.kind === 'latest') && f.rows > 0 && !f.readingsInserted && !f.error && f.processedAt < REPROCESS_BEFORE;
    const seen = new Map(done.filter((f) => !retry(f)).map((f) => [f.fileKey, f.etag]));
    const pending = objects
      .filter((o) => seen.get(o.key) !== o.etag)
      .sort((a, b) => a.lastModified.getTime() - b.lastModified.getTime())
      .slice(0, settings.maxFilesPerRun ?? 50);

    for (const obj of pending) {
      const record: Partial<IngestedFile> = {
        connectionId: conn.id,
        fileKey: obj.key,
        etag: obj.etag,
        kind: 'ignored',
        rows: 0,
        readingsInserted: 0,
        readingsCovered: 0,
        alarms: 0,
        error: null,
        processedAt: new Date(),
      };
      try {
        const rows = await readTabularFile(obj.key, await store.get(obj.key));
        const parsed = adapter.parseBatchFile!(ctx, obj.key, rows);
        record.kind = parsed.kind;
        record.rows = rows.length;
        await this.devices.upsertFromProvider(conn.id, parsed.devices);
        // O arquivo é o histórico oficial: a leitura que o MQTT já trouxe passa a valer como dele, sem repetir.
        const missing = await this.ingestion.adoptFromMqtt(conn.id, parsed.readings);
        record.readingsCovered = parsed.readings.length - missing.length;
        record.readingsInserted = await this.ingestion.ingest(conn.id, missing);
        record.alarms = await this.alarms.ingest(conn.id, parsed.alarms);
        if (parsed.warnings?.length) {
          record.error = parsed.warnings.join(' · ').slice(0, 2000);
          summary.errors.push(`${obj.key}: ${record.error}`);
          this.logger.warn(`Batch ${conn.name}: ${obj.key}: ${record.error}`);
        }
        summary.readingsInserted += record.readingsInserted;
        summary.alarms += record.alarms;
      } catch (err) {
        record.error = (err instanceof Error ? err.message : String(err)).slice(0, 2000);
        summary.errors.push(`${obj.key}: ${record.error}`);
        this.logger.warn(`Falha ao importar ${obj.key}: ${record.error}`);
      }
      await this.files.upsert(record, ['connectionId', 'fileKey']);
      summary.filesProcessed++;
    }

    await this.providers.markSync(conn.id, {
      lastSyncAt: new Date(),
      lastError: summary.errors.length ? summary.errors.slice(-1)[0].slice(0, 2000) : null,
    });
    if (summary.filesProcessed) {
      this.logger.log(
        `Batch ${conn.name}: ${summary.filesProcessed} arquivo(s), ${summary.readingsInserted} leituras, ${summary.alarms} alarmes`,
      );
    }
    return summary;
  }
}
