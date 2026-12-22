import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Events, ReadingEventItem, ReadingsIngestedEvent } from '../../common/events.js';
import { DevicesService } from '../devices/devices.service.js';
import { NormalizedReading } from '../providers/provider-adapter.interface.js';
import { ADOPT_WINDOW_MS, adoptFromMqttSql, canAdopt, canDedupe, dedupeBatch, DedupeRow, DUPLICATE_MS, storedDuplicatesSql } from './dedupe.js';
import { Reading } from './entities/reading.entity.js';

const CHUNK = 1000;

/**
 * Porta de entrada única das leituras, venham de pull (cron) ou de webhook.
 * Grava na hypertable, atualiza o status do dispositivo e publica o evento
 * `readings.ingested`, que alimenta alertas, tempo real e webhooks de saída.
 */
@Injectable()
export class IngestionService {
  private readonly logger = new Logger(IngestionService.name);

  constructor(
    @InjectRepository(Reading) private readonly repo: Repository<Reading>,
    private readonly devices: DevicesService,
    private readonly events: EventEmitter2,
  ) {}

  async ingest(connectionId: string, readings: NormalizedReading[]): Promise<number> {
    if (!readings.length) return 0;
    const deviceMap = await this.devices.resolveExternalIds(
      connectionId,
      readings.map((r) => r.externalDeviceId),
    );

    const mapped = readings
      .map((r) => {
        const device = deviceMap.get(r.externalDeviceId);
        if (!device) return null;
        return {
          time: r.time,
          deviceId: device.id,
          metric: r.metric,
          value: r.value,
          unit: r.unit ?? null,
          raw: (r.raw ?? null) as Reading['raw'],
        };
      })
      .filter((r): r is NonNullable<typeof r> => r !== null);
    const rows = dedupeBatch(mapped);

    let inserted: ReadingEventItem[] = [];
    for (let i = 0; i < rows.length; i += CHUNK) {
      const chunk = await this.withoutStored(rows.slice(i, i + CHUNK));
      if (!chunk.length) continue;
      const result = await this.repo
        .createQueryBuilder()
        .insert()
        .into(Reading)
        .values(chunk)
        .orIgnore() // leituras repetidas (mesmo time/device/metric) são ignoradas
        .returning(['time', 'deviceId', 'metric', 'value', 'unit'])
        .execute();
      const raw = (result.raw ?? []) as Array<Record<string, unknown>>;
      inserted = inserted.concat(
        raw.map((r) => ({
          time: new Date(r.time as string),
          deviceId: r.device_id as string,
          metric: r.metric as string,
          value: Number(r.value),
          unit: (r.unit as string | null) ?? null,
        })),
      );
    }

    if (inserted.length) {
      const lastSeen = new Map<string, Date>();
      for (const r of inserted) {
        const prev = lastSeen.get(r.deviceId);
        if (!prev || prev < r.time) lastSeen.set(r.deviceId, r.time);
      }
      await this.devices.touch(lastSeen);
      const event: ReadingsIngestedEvent = { connectionId, readings: inserted };
      this.events.emit(Events.READINGS_INGESTED, event);
    }
    this.logger.debug(`Conexão ${connectionId}: ${inserted.length}/${readings.length} leituras novas`);
    return inserted.length;
  }

  /** Marca como do arquivo as leituras que o MQTT já tinha trazido (ver dedupe.ts) e devolve as que faltam gravar. */
  async adoptFromMqtt(connectionId: string, readings: NormalizedReading[]): Promise<NormalizedReading[]> {
    const check = readings.filter((r) => canAdopt(r));
    const adopted = new Set<NormalizedReading>();
    for (let i = 0; i < check.length; i += CHUNK) {
      const part = check.slice(i, i + CHUNK);
      const found: { i: number }[] = await this.repo.query(adoptFromMqttSql, [
        part.map((r) => r.time),
        part.map((r) => r.externalDeviceId),
        part.map((r) => r.metric),
        part.map((r) => r.value),
        connectionId,
        new Date(Date.now() - ADOPT_WINDOW_MS),
        part.map((r) => JSON.stringify(r.raw ?? {})),
      ]);
      for (const f of found) adopted.add(part[f.i - 1]);
    }
    return adopted.size ? readings.filter((r) => !adopted.has(r)) : readings;
  }

  /** Tira as leituras que já chegaram por outro caminho com o horário um pouco diferente (ver dedupe.ts). */
  private async withoutStored<T extends DedupeRow>(rows: T[]): Promise<T[]> {
    const check = rows.filter((r) => canDedupe(r));
    if (!check.length) return rows;
    const times = check.map((r) => r.time.getTime());
    const [from, to] = [new Date(Math.min(...times) - DUPLICATE_MS), new Date(Math.max(...times) + DUPLICATE_MS)];
    const found: { i: number }[] = await this.repo.query(storedDuplicatesSql, [
      check.map((r) => r.time),
      check.map((r) => r.deviceId),
      check.map((r) => r.metric),
      check.map((r) => r.value),
      from,
      to,
    ]);
    if (!found.length) return rows;
    const skip = new Set<T>(found.map((f) => check[f.i - 1]));
    return rows.filter((r) => !skip.has(r));
  }
}
