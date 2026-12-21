import { Injectable } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { Metrics } from '../../common/enums.js';
import { APP_TIMEZONE } from '../../common/utils/timezone.js';
import { Meter } from '../meters/entities/meter.entity.js';
import { Reservoir } from '../reservoirs/entities/reservoir.entity.js';
import { levelParams, levelPercentSql } from '../reservoirs/level-sql.js';
import { ConsumptionService } from './consumption.service.js';
import { ReportQueryDto } from './dto/report.dto.js';

@Injectable()
export class ReportsService {
  constructor(
    @InjectRepository(Meter) private readonly meters: Repository<Meter>,
    @InjectRepository(Reservoir) private readonly reservoirs: Repository<Reservoir>,
    @InjectDataSource() private readonly db: DataSource,
    private readonly consumption: ConsumptionService,
  ) {}

  /** Relatório de consumo por medidor e por intervalo. */
  async consumptionReport(q: ReportQueryDto) {
    const { from, to } = q.resolve();
    const bucket = q.bucket ?? '1 day';
    const meters = await this.meters.find({ where: q.group ? { groupName: q.group, active: true } : { active: true } });
    const withDevice = meters.filter((m): m is Meter & { deviceId: string } => !!m.deviceId);
    const points = await this.consumption.byBucket(withDevice.map((m) => m.deviceId), from, to, bucket);
    const byDevice = new Map(withDevice.map((m) => [m.deviceId, m]));

    const rows = points.map((p) => {
      const m = byDevice.get(p.deviceId)!;
      return {
        medidor: m.code,
        nome: m.name,
        unidade_consumidora: m.consumerUnit,
        grupo: m.groupName,
        periodo: p.bucket,
        consumo: round(p.consumption * m.multiplier),
        leitura: round(p.reading * m.multiplier),
        unidade: m.unit,
      };
    });
    const totals = withDevice.map((m) => ({
      meterId: m.id,
      code: m.code,
      name: m.name,
      total: round(points.filter((p) => p.deviceId === m.deviceId).reduce((s, p) => s + p.consumption, 0) * m.multiplier),
      unit: m.unit,
    }));
    return { period: { from, to, bucket }, totals, rows };
  }

  /** Relatório de níveis dos reservatórios (mín./méd./máx. por intervalo). */
  async reservoirReport(q: ReportQueryDto) {
    const { from, to } = q.resolve();
    const bucket = q.bucket ?? '1 day';
    const list = await this.reservoirs.find({ where: q.group ? { groupName: q.group, active: true } : { active: true } });
    const withDevice = list.filter((r): r is Reservoir & { deviceId: string } => !!r.deviceId);
    if (!withDevice.length) return { period: { from, to, bucket }, rows: [] };
    const [ids, heights, offsets] = levelParams(withDevice);
    const data = await this.db.query(
      `SELECT device_id, time_bucket($1::interval, time, $6) AS bucket,
              min(value) AS min, avg(value) AS avg, max(value) AS max
         FROM ${levelPercentSql({ ids: '$2', heights: '$3', offsets: '$7', time: 'r.time >= $4 AND r.time < $5' })} lv
        GROUP BY 1, 2 ORDER BY 1, 2`,
      [bucket, ids, heights, from, to, APP_TIMEZONE, offsets],
    );
    const byDevice = new Map(withDevice.map((r) => [r.deviceId, r]));
    const rows = data.map((d: Record<string, unknown>) => {
      const r = byDevice.get(d.device_id as string)!;
      return {
        reservatorio: r.name,
        grupo: r.groupName,
        periodo: d.bucket as Date,
        nivel_min_pct: round(Number(d.min)),
        nivel_medio_pct: round(Number(d.avg)),
        nivel_max_pct: round(Number(d.max)),
        abaixo_do_minimo: Number(d.min) < r.minLevelPercent ? 'sim' : 'não',
      };
    });
    return { period: { from, to, bucket }, rows };
  }

  /** Resumo de alertas por severidade, status e regra. */
  async alertsReport(q: ReportQueryDto) {
    const { from, to } = q.resolve();
    const rows = await this.db.query(
      `SELECT r.name AS regra, a.severity AS severidade, a.status AS status, count(*)::int AS quantidade,
              round(avg(EXTRACT(EPOCH FROM (COALESCE(a.resolved_at, now()) - a.triggered_at)) / 60)::numeric, 1)::float AS duracao_media_min
         FROM alerts a LEFT JOIN alert_rules r ON r.id = a.rule_id
        WHERE a.triggered_at >= $1 AND a.triggered_at < $2
        GROUP BY 1, 2, 3 ORDER BY quantidade DESC`,
      [from, to],
    );
    return { period: { from, to }, rows };
  }
}

function round(n: number, digits = 3): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}
