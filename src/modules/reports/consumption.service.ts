import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { Bucket } from '../../common/dto/period-query.dto.js';
import { Metrics } from '../../common/enums.js';
import { APP_TIMEZONE } from '../../common/utils/timezone.js';

export interface ConsumptionPoint {
  deviceId: string;
  bucket: Date;
  consumption: number;
  reading: number;
}

/**
 * Consumo = diferença do totalizador (métrica `volume`) entre o fim de um intervalo
 * e o fim do intervalo anterior. Viradas/trocas de medidor (diferença negativa) viram 0.
 */
@Injectable()
export class ConsumptionService {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  async byBucket(deviceIds: string[], from: Date, to: Date, bucket: Bucket, metric: string = Metrics.VOLUME): Promise<ConsumptionPoint[]> {
    if (!deviceIds.length) return [];
    const rows = await this.db.query(
      `WITH b AS (
         SELECT device_id, time_bucket($1::interval, time, $6) AS bucket, last(value, time) AS v
           FROM readings
          WHERE device_id IN (SELECT id FROM devices) AND metric = $2 AND device_id = ANY($3::uuid[])
            AND time >= $4::timestamptz - $1::interval AND time < $5
          GROUP BY 1, 2
       ), d AS (
         SELECT device_id, bucket, v,
                GREATEST(v - lag(v) OVER (PARTITION BY device_id ORDER BY bucket), 0) AS consumption
           FROM b
       )
       SELECT device_id, bucket, v, consumption FROM d
        WHERE bucket >= time_bucket($1::interval, $4::timestamptz, $6) AND consumption IS NOT NULL
        ORDER BY device_id, bucket`,
      [bucket, metric, deviceIds, from, to, APP_TIMEZONE],
    );
    return rows.map((r: Record<string, unknown>) => ({
      deviceId: r.device_id as string,
      bucket: r.bucket as Date,
      consumption: Number(r.consumption),
      reading: Number(r.v),
    }));
  }

  /** Consumo total de cada dispositivo no período. */
  async totals(deviceIds: string[], from: Date, to: Date): Promise<Map<string, number>> {
    const points = await this.byBucket(deviceIds, from, to, '1 hour');
    const totals = new Map<string, number>();
    for (const p of points) totals.set(p.deviceId, (totals.get(p.deviceId) ?? 0) + p.consumption);
    return totals;
  }
}
