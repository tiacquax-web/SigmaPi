import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { Bucket } from '../../common/dto/period-query.dto.js';
import { APP_TIMEZONE } from '../../common/utils/timezone.js';

export interface LatestReading {
  deviceId: string;
  metric: string;
  time: Date;
  value: number;
  unit: string | null;
}

export interface SeriesPoint {
  time: Date;
  avg: number;
  min: number;
  max: number;
  last: number;
  count: number;
}

@Injectable()
export class ReadingsService {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  /** Última leitura de cada métrica dos dispositivos informados. */
  async latest(deviceIds: string[], metric?: string): Promise<LatestReading[]> {
    if (!deviceIds.length) return [];
    const rows = await this.db.query(
      `SELECT DISTINCT ON (device_id, metric) device_id, metric, time, value, unit
         FROM readings
        WHERE device_id IN (SELECT id FROM devices) AND device_id = ANY($1::uuid[]) AND ($2::text IS NULL OR metric = $2)
        ORDER BY device_id, metric, time DESC`,
      [deviceIds, metric ?? null],
    );
    return rows.map((r: Record<string, unknown>) => ({
      deviceId: r.device_id as string,
      metric: r.metric as string,
      time: r.time as Date,
      value: Number(r.value),
      unit: (r.unit as string | null) ?? null,
    }));
  }

  /** Última leitura de cada métrica de todos os dispositivos que comunicaram nos últimos 7 dias. */
  async fleetLatest(metric?: string): Promise<LatestReading[]> {
    const rows = await this.db.query(
      `SELECT DISTINCT ON (device_id, metric) device_id, metric, time, value, unit
         FROM readings
        WHERE device_id IN (SELECT id FROM devices) AND time > now() - interval '7 days' AND ($1::text IS NULL OR metric = $1)
        ORDER BY device_id, metric, time DESC`,
      [metric ?? null],
    );
    return rows.map((r: Record<string, unknown>) => ({
      deviceId: r.device_id as string,
      metric: r.metric as string,
      time: r.time as Date,
      value: Number(r.value),
      unit: (r.unit as string | null) ?? null,
    }));
  }

  /** Leituras brutas de um dispositivo no período. */
  async raw(deviceId: string, from: Date, to: Date, metric?: string, limit = 5000) {
    return this.db.query(
      `SELECT time, metric, value, unit FROM readings
        WHERE device_id IN (SELECT id FROM devices) AND device_id = $1 AND time >= $2 AND time < $3 AND ($4::text IS NULL OR metric = $4)
        ORDER BY time DESC LIMIT $5`,
      [deviceId, from, to, metric ?? null, limit],
    );
  }

  /** Série agregada com time_bucket do TimescaleDB. */
  async series(deviceId: string, metric: string, from: Date, to: Date, bucket: Bucket): Promise<SeriesPoint[]> {
    const rows = await this.db.query(
      `SELECT time_bucket($1::interval, time, $6) AS bucket,
              avg(value) AS avg, min(value) AS min, max(value) AS max,
              last(value, time) AS last, count(*) AS count
         FROM readings
        WHERE device_id IN (SELECT id FROM devices) AND device_id = $2 AND metric = $3 AND time >= $4 AND time < $5
        GROUP BY bucket ORDER BY bucket`,
      [bucket, deviceId, metric, from, to, APP_TIMEZONE],
    );
    return rows.map((r: Record<string, unknown>) => ({
      time: r.bucket as Date,
      avg: Number(r.avg),
      min: Number(r.min),
      max: Number(r.max),
      last: Number(r.last),
      count: Number(r.count),
    }));
  }
}
