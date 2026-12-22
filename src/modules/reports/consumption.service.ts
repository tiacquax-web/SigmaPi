import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { Bucket } from '../../common/dto/period-query.dto.js';
import { Metrics } from '../../common/enums.js';
import { loadSegments, seriesSql, totalizerMetric } from '../meters/meter-series.js';
import { APP_TIMEZONE } from '../../common/utils/timezone.js';

export interface ConsumptionPoint {
  deviceId: string;
  bucket: Date;
  consumption: number;
  /** Totalizador no fim do intervalo, como no visor (com o multiplicador do medidor da época). */
  dial: number;
}

/**
 * Consumo = diferença do totalizador (métrica `volume`) entre o fim de um intervalo
 * e o fim do intervalo anterior. Trocas de medidor registradas entram emendadas (ver
 * meters/meter-series.ts); outras quedas do totalizador (diferença negativa) viram 0.
 */
@Injectable()
export class ConsumptionService {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  async byBucket(deviceIds: string[], from: Date, to: Date, bucket: Bucket, metric: string = Metrics.VOLUME): Promise<ConsumptionPoint[]> {
    if (!deviceIds.length) return [];
    const segments = await loadSegments(this.db, deviceIds, metric);
    const source = seriesSql({ segments: '$3', metric: '$2', time: (c) => `${c} >= $4::timestamptz - $1::interval AND ${c} < $5` });
    const rows = await this.db.query(
      `WITH b AS (
         SELECT device_id, time_bucket($1::interval, time, $6) AS bucket, last(value, time) AS v, last(dial, time) AS dial
           FROM ${source} r
          GROUP BY 1, 2
       ), d AS (
         SELECT device_id, bucket, dial,
                GREATEST(v - lag(v) OVER (PARTITION BY device_id ORDER BY bucket), 0) AS consumption
           FROM b
       )
       SELECT device_id, bucket, dial, consumption FROM d
        WHERE bucket >= time_bucket($1::interval, $4::timestamptz, $6) AND consumption IS NOT NULL
        ORDER BY device_id, bucket`,
      [bucket, metric, JSON.stringify(segments), from, to, APP_TIMEZONE],
    );
    return rows.map((r: Record<string, unknown>) => ({
      deviceId: r.device_id as string,
      bucket: r.bucket as Date,
      consumption: Number(r.consumption),
      dial: Number(r.dial),
    }));
  }

  /** Como byBucket, escolhendo a métrica do totalizador pelo tipo de cada medidor (energia em kWh). */
  async byMeters(meters: { deviceId: string; utility: string }[], from: Date, to: Date, bucket: Bucket): Promise<ConsumptionPoint[]> {
    const groups = new Map<string, string[]>();
    for (const m of meters) groups.set(totalizerMetric(m.utility), [...(groups.get(totalizerMetric(m.utility)) ?? []), m.deviceId]);
    return (await Promise.all([...groups].map(([metric, ids]) => this.byBucket(ids, from, to, bucket, metric)))).flat();
  }

  /** Consumo total de cada dispositivo no período. */
  async totals(deviceIds: string[], from: Date, to: Date): Promise<Map<string, number>> {
    const points = await this.byBucket(deviceIds, from, to, '1 hour');
    const totals = new Map<string, number>();
    for (const p of points) totals.set(p.deviceId, (totals.get(p.deviceId) ?? 0) + p.consumption);
    return totals;
  }
}
