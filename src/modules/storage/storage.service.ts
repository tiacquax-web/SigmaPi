import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { currentActor, runAsSystem, runWithTenant } from '../../common/tenancy/tenant-context.js';
import { withClusterLock } from '../../common/utils/cluster-lock.js';
import { APP_TIMEZONE } from '../../common/utils/timezone.js';
import { FIELD_PROVIDER } from '../providers/entities/provider-connection.entity.js';
import { ProviderRegistry } from '../providers/provider-registry.service.js';
import { UpdateRetentionDto } from './storage.dto.js';
import { addDays, countSql, daysToClean, DEFAULT_RAW_DAYS, deleteSql, KEEP_EVERY, MIN_RAW_DAYS, stripSql } from './thinning.js';

/** Dias tratados por integração a cada noite: o histórico acumulado é limpo aos poucos. */
const MAX_DAYS_PER_RUN = 60;

export interface CleanupResult {
  connections: number;
  days: number;
  removed: number;
  errors: string[];
}

interface Target {
  connection_id: string;
  tenant_id: string;
  name: string;
  raw_days: number;
  cleaned_until: Date | null;
  devices: string[];
}

/**
 * Espaço das leituras e prazo do dado bruto por integração. Passado o prazo, em vez de apagar o
 * histórico, fica uma leitura por intervalo na própria tabela (ver thinning.ts): consumo, cobrança
 * e gráficos continuam usando as mesmas consultas. Só roda para integração com a limpeza ligada.
 */
@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly registry: ProviderRegistry,
  ) {}

  async overview() {
    return runAsSystem(async () => {
      const timescale = await this.hasTimescale();
      const [[size], hot, connections]: [{ database: string; readings: string }[], { hot: string; compressed: string }[], Record<string, any>[]] = await Promise.all([
        this.db.query(
          `SELECT pg_database_size(current_database()) AS database,
                  ${timescale ? `coalesce(hypertable_size('readings'), 0)` : `pg_total_relation_size('readings')`} AS readings`,
        ),
        timescale
          ? this.db.query(
              `SELECT coalesce(sum(s.total_bytes) FILTER (WHERE NOT c.is_compressed), 0) AS hot, coalesce(sum(s.total_bytes) FILTER (WHERE c.is_compressed), 0) AS compressed
                 FROM chunks_detailed_size('readings') s
                 JOIN timescaledb_information.chunks c ON c.chunk_schema = s.chunk_schema AND c.chunk_name = s.chunk_name`,
            )
          : [],
        this.db.query(
          `WITH r AS (
             SELECT device_id, count(*) AS total, min(time) AS oldest,
                    count(*) FILTER (WHERE received_at > now() - interval '24 hours') AS day
               FROM readings GROUP BY device_id)
           SELECT c.id, c.name, c.provider_code, c.enabled AS connection_enabled, t.name AS tenant,
                  count(r.device_id)::int AS devices, coalesce(sum(r.total), 0)::float8 AS readings,
                  coalesce(sum(r.day), 0)::float8 AS last_day, min(r.oldest) AS oldest,
                  p.enabled, p.raw_days, p.cleaned_until, p.last_run_at, p.removed_total, p.last_error
             FROM provider_connections c
             JOIN tenants t ON t.id = c.tenant_id
             LEFT JOIN devices d ON d.connection_id = c.id
             LEFT JOIN r ON r.device_id = d.id
             LEFT JOIN reading_retention p ON p.connection_id = c.id
            WHERE c.provider_code <> $1
            GROUP BY c.id, t.name, p.connection_id
            ORDER BY readings DESC, c.name`,
          [FIELD_PROVIDER],
        ),
      ]);
      return {
        databaseBytes: Number(size.database),
        readingsBytes: Number(size.readings),
        hotBytes: hot[0] ? Number(hot[0].hot) : null,
        compressedBytes: hot[0] ? Number(hot[0].compressed) : null,
        minRawDays: MIN_RAW_DAYS,
        connections: connections
          .filter((c) => this.collects(c.provider_code))
          .map((c) => {
            const rawDays = c.raw_days ?? DEFAULT_RAW_DAYS;
            return {
              id: c.id as string,
              name: c.name as string,
              tenant: c.tenant as string,
              provider: this.registry.get(c.provider_code).displayName,
              devices: c.devices as number,
              readings: Number(c.readings),
              readingsLastDay: Number(c.last_day),
              oldest: c.oldest as Date | null,
              enabled: !!c.enabled,
              rawDays,
              /** Quando a primeira leitura passa do prazo: antes disso a limpeza não tem o que fazer. */
              startsAt: c.oldest ? addDays(new Date(c.oldest), rawDays) : null,
              cleanedUntil: c.cleaned_until as Date | null,
              lastRunAt: c.last_run_at as Date | null,
              removedTotal: Number(c.removed_total ?? 0),
              lastError: c.last_error as string | null,
            };
          }),
      };
    });
  }

  async update(connectionId: string, dto: UpdateRetentionDto) {
    const [conn]: { tenant_id: string; provider_code: string }[] = await runAsSystem(() =>
      this.db.query(`SELECT tenant_id, provider_code FROM provider_connections WHERE id = $1`, [connectionId]),
    );
    if (!conn || !this.collects(conn.provider_code)) throw new NotFoundException('Integração não encontrada');
    await runWithTenant(
      conn.tenant_id,
      () =>
        this.db.query(
          `INSERT INTO reading_retention (connection_id, enabled, raw_days) VALUES ($1, $2, $3)
           ON CONFLICT (connection_id) DO UPDATE SET enabled = EXCLUDED.enabled, raw_days = EXCLUDED.raw_days, updated_at = now()`,
          [connectionId, dto.enabled, dto.rawDays],
        ),
      currentActor(),
    );
    return { ok: true };
  }

  /** Todo dia às 4h30: depois da cópia de segurança (3h no servidor) e do aprendizado dos padrões (3h30). */
  @Cron('0 30 4 * * *', { timeZone: APP_TIMEZONE })
  async nightly(): Promise<void> {
    await this.run().catch((err) => this.logger.error(`Limpeza das leituras: ${err}`));
  }

  async run(): Promise<CleanupResult> {
    const result: CleanupResult = { connections: 0, days: 0, removed: 0, errors: [] };
    const done = await runAsSystem(() =>
      withClusterLock(this.db, 'sigmapi:reading-retention', async () => {
        const targets: Target[] = await this.db.query(
          `SELECT p.connection_id, p.tenant_id, c.name, p.raw_days, p.cleaned_until, coalesce(array_agg(d.id) FILTER (WHERE d.id IS NOT NULL), '{}') AS devices
             FROM reading_retention p
             JOIN provider_connections c ON c.id = p.connection_id
             LEFT JOIN devices d ON d.connection_id = c.id
            WHERE p.enabled GROUP BY p.connection_id, c.name`,
        );
        const timescale = await this.hasTimescale();
        for (const t of targets) {
          result.connections++;
          try {
            await this.cleanConnection(t, timescale, result);
            await this.db.query(`UPDATE reading_retention SET last_run_at = now(), last_error = NULL WHERE connection_id = $1`, [t.connection_id]);
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            result.errors.push(`${t.name}: ${message}`);
            this.logger.error(`Limpeza das leituras de ${t.name}: ${message}`);
            await this.db.query(`UPDATE reading_retention SET last_run_at = now(), last_error = $2 WHERE connection_id = $1`, [t.connection_id, message.slice(0, 500)]);
          }
        }
        return true;
      }),
    );
    if (!done) result.errors.push('A limpeza já está em andamento');
    if (result.removed) this.logger.log(`Limpeza: ${result.removed} leituras antigas resumidas em ${result.days} dia(s)`);
    return result;
  }

  private async cleanConnection(t: Target, timescale: boolean, result: CleanupResult): Promise<void> {
    if (!t.devices.length) return;
    const [{ oldest }] = await this.db.query(`SELECT min(time) AS oldest FROM readings WHERE device_id = ANY($1::uuid[])`, [t.devices]);
    for (const day of daysToClean({ oldest, cleanedUntil: t.cleaned_until, rawDays: t.raw_days, now: new Date(), max: MAX_DAYS_PER_RUN })) {
      const removed = await this.cleanDay(t, day, timescale);
      result.days++;
      result.removed += removed;
    }
  }

  /** Um dia por transação: se algo falhar, aquele dia fica exatamente como estava. */
  private async cleanDay(t: Target, day: Date, timescale: boolean): Promise<number> {
    const end = addDays(day, 1);
    const params = [t.devices, day, end];
    const keep = JSON.stringify(KEEP_EVERY);
    const runner = this.db.createQueryRunner();
    await runner.connect();
    try {
      // Mexer nas partições exige o dono da tabela; o próximo uso da conexão volta ao papel restrito.
      await runner.query(`RESET ROLE`);
      const [{ removable, strippable }] = await runner.query(countSql, [...params, keep]);
      let removed = 0;
      await runner.startTransaction();
      try {
        if (removable || strippable) {
          const chunks: { chunk: string }[] = timescale
            ? await runner.query(
                `SELECT format('%I.%I', chunk_schema, chunk_name) AS chunk FROM timescaledb_information.chunks
                  WHERE hypertable_schema = 'public' AND hypertable_name = 'readings' AND range_start < $2 AND range_end > $1`,
                [day, end],
              )
            : [];
          for (const { chunk } of chunks) await runner.query(`SELECT decompress_chunk($1::regclass, true)`, [chunk]);
          [{ removed }] = await runner.query(deleteSql, [...params, keep]);
          await runner.query(stripSql, [...params, keep]);
          for (const { chunk } of chunks) await runner.query(`SELECT compress_chunk($1::regclass, true)`, [chunk]);
        }
        await runner.query(
          `UPDATE reading_retention SET cleaned_until = greatest(cleaned_until, $2), removed_total = removed_total + $3 WHERE connection_id = $1`,
          [t.connection_id, end, removed],
        );
        await runner.commitTransaction();
      } catch (err) {
        await runner.rollbackTransaction();
        throw err;
      }
      return removed;
    } finally {
      await runner.release();
    }
  }

  /** Integração que traz leituras (as de saída e as desconhecidas ficam de fora). */
  private collects(code: string): boolean {
    return code !== FIELD_PROVIDER && this.registry.has(code) && !this.registry.get(code).capabilities.outbound;
  }

  private async hasTimescale(): Promise<boolean> {
    const rows = await this.db.query(`SELECT 1 FROM pg_extension WHERE extname = 'timescaledb'`);
    return rows.length > 0;
  }
}
