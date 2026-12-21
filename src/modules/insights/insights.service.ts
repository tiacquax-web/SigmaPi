import { Injectable } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { Metrics } from '../../common/enums.js';
import { APP_TIMEZONE } from '../../common/utils/timezone.js';
import { Meter } from '../meters/entities/meter.entity.js';
import { Reservoir } from '../reservoirs/entities/reservoir.entity.js';
import { levelParams, levelPercentSql } from '../reservoirs/level-sql.js';
import { ConsumptionService } from '../reports/consumption.service.js';

const TZ = APP_TIMEZONE;

/**
 * Inteligência sobre os dados: o que o operador precisa saber sem abrir gráfico por gráfico.
 */
@Injectable()
export class InsightsService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    @InjectRepository(Meter) private readonly meters: Repository<Meter>,
    @InjectRepository(Reservoir) private readonly reservoirs: Repository<Reservoir>,
    private readonly consumption: ConsumptionService,
  ) {}

  /** Painel geral: saúde da frota, alertas abertos e consumo de hoje x ontem. */
  async overview() {
    const [devices, alerts, ingestion] = await Promise.all([
      this.db.query(`SELECT kind, status, count(*)::int AS total FROM devices GROUP BY 1, 2`),
      this.db.query(
        `SELECT severity, count(*)::int AS total FROM alerts WHERE status <> 'resolved' GROUP BY 1`,
      ),
      this.db.query(
        `SELECT count(*)::int AS last_hour, count(DISTINCT device_id)::int AS devices_reporting
           FROM readings WHERE time > now() - interval '1 hour' AND device_id IN (SELECT id FROM devices)`,
      ),
    ]);

    const now = new Date();
    const startToday = await this.startOfDay(0);
    const startYesterday = await this.startOfDay(1);
    const sameTimeYesterday = new Date(now.getTime() - 24 * 3600 * 1000);
    const meterDevices = (await this.meters.find({ where: { active: true } }))
      .map((m) => m.deviceId)
      .filter((id): id is string => !!id);
    const [today, yesterday] = await Promise.all([
      this.consumption.totals(meterDevices, startToday, now),
      this.consumption.totals(meterDevices, startYesterday, sameTimeYesterday),
    ]);
    const sum = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0);
    const todayTotal = sum(today);
    const yesterdayTotal = sum(yesterday);

    return {
      generatedAt: now,
      devices,
      openAlerts: alerts,
      ingestion: ingestion[0],
      consumption: {
        todayUntilNow: round(todayTotal),
        yesterdaySamePeriod: round(yesterdayTotal),
        variationPercent: yesterdayTotal > 0 ? round(((todayTotal - yesterdayTotal) / yesterdayTotal) * 100, 1) : null,
      },
    };
  }

  /**
   * Suspeita de vazamento: medidores com consumo em TODAS as horas da madrugada
   * (02h–05h, horário local) nas últimas `nights` noites. Consumo contínuo de madrugada
   * é o sinal clássico de vazamento ou torneira aberta.
   */
  async leakSuspects(nights = 3, minHourly = 0.001, meterIds?: string[]) {
    const meters = (await this.meters.find({ where: { active: true } })).filter((m) => m.deviceId && !m.settings?.ignoreLeak && (!meterIds || meterIds.includes(m.id)));
    if (!meters.length) return [];
    const from = await this.startOfDay(nights);
    const points = await this.consumption.byBucket(meters.map((m) => m.deviceId!), from, new Date(), '1 hour');

    const suspects = [];
    for (const m of meters) {
      const night = points.filter((p) => {
        if (p.deviceId !== m.deviceId) return false;
        const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', hourCycle: 'h23' }).format(p.bucket));
        return hour >= 2 && hour < 5;
      });
      const expectedHours = nights * 3;
      if (night.length < expectedHours) continue;
      const allConsuming = night.every((p) => p.consumption * m.multiplier >= minHourly);
      if (!allConsuming) continue;
      const minNight = Math.min(...night.map((p) => p.consumption));
      suspects.push({
        meterId: m.id,
        code: m.code,
        name: m.name,
        consumerUnit: m.consumerUnit,
        minNightHourly: round(minNight * m.multiplier),
        estimatedDailyLoss: round(minNight * m.multiplier * 24),
        unit: m.unit,
        nightsAnalyzed: nights,
      });
    }
    return suspects.sort((a, b) => b.estimatedDailyLoss - a.estimatedDailyLoss);
  }

  /**
   * Consumo fora do padrão: compara o consumo de hoje (até agora) com a média do mesmo
   * período nas últimas 4 semanas, no mesmo dia da semana.
   */
  async consumptionAnomalies(highFactor = 1.5, lowFactor = 0.3, meterIds?: string[]) {
    const meters = (await this.meters.find({ where: { active: true } })).filter((m) => m.deviceId && !m.settings?.ignoreAnomaly && (!meterIds || meterIds.includes(m.id)));
    if (!meters.length) return [];
    const ids = meters.map((m) => m.deviceId!);
    const now = new Date();
    const startToday = await this.startOfDay(0);
    const today = await this.consumption.totals(ids, startToday, now);
    const history = await Promise.all(
      [1, 2, 3, 4].map((w) => {
        const shift = w * 7 * 24 * 3600 * 1000;
        return this.consumption.totals(ids, new Date(startToday.getTime() - shift), new Date(now.getTime() - shift));
      }),
    );

    const result = [];
    for (const m of meters) {
      const samples = history.map((h) => h.get(m.deviceId!)).filter((v): v is number => v !== undefined);
      if (samples.length < 2) continue;
      const baseline = samples.reduce((a, b) => a + b, 0) / samples.length;
      const current = today.get(m.deviceId!) ?? 0;
      if (baseline <= 0) continue;
      const ratio = current / baseline;
      if (ratio >= highFactor || ratio <= lowFactor) {
        result.push({
          meterId: m.id,
          code: m.code,
          name: m.name,
          today: round(current * m.multiplier),
          baseline: round(baseline * m.multiplier),
          ratio: round(ratio, 2),
          type: ratio >= highFactor ? 'acima_do_normal' : 'abaixo_do_normal',
          unit: m.unit,
        });
      }
    }
    return result.sort((a, b) => b.ratio - a.ratio);
  }

  /**
   * Autonomia dos reservatórios: tendência do nível nas últimas `hours` horas
   * (regressão linear) e previsão de quando atinge o mínimo e quando esvazia.
   */
  async reservoirForecast(hours = 6) {
    const list = (await this.reservoirs.find({ where: { active: true } })).filter((r) => r.deviceId);
    if (!list.length) return [];
    // Nível em % (sensores em cm/mca, como os da Metam, são convertidos pela altura). A tendência
    // usa as últimas `hours` horas; o nível atual é a última leitura das últimas 48 h.
    const [ids, heights, offsets] = levelParams(list);
    const rows: { device_id: string; slope: number | null; last: number | null }[] = await this.db.query(
      `SELECT device_id,
              regr_slope(value, EXTRACT(EPOCH FROM time)) FILTER (WHERE time > now() - ($4 || ' hours')::interval) * 3600 AS slope,
              last(value, time) AS last
         FROM ${levelPercentSql({ ids: '$1', heights: '$2', offsets: '$3', time: "r.time > now() - interval '48 hours'" })} lv
        GROUP BY device_id`,
      [ids, heights, offsets, String(hours)],
    );
    const byDevice = new Map(rows.map((r) => [r.device_id, r]));
    return list.map((r) => {
      const d = byDevice.get(r.deviceId!);
      const slope = d?.slope !== null && d?.slope !== undefined ? Number(d.slope) : null; // % por hora
      const level = d?.last !== null && d?.last !== undefined ? Number(d.last) : null;
      const falling = slope !== null && slope < -0.05;
      return {
        reservoirId: r.id,
        name: r.name,
        levelPercent: level !== null ? round(level, 1) : null,
        trendPercentPerHour: slope !== null ? round(slope, 2) : null,
        trendLitersPerHour: slope !== null ? round((slope / 100) * r.capacityLiters, 0) : null,
        hoursToMinimum:
          falling && level !== null && level > r.minLevelPercent ? round((level - r.minLevelPercent) / -slope!, 1) : null,
        hoursToEmpty: falling && level !== null ? round(level / -slope!, 1) : null,
        status: level === null ? 'sem_dados' : slope === null ? 'estavel' : falling ? 'esvaziando' : slope > 0.05 ? 'enchendo' : 'estavel',
      };
    });
  }

  /** Início do dia (00:00 no fuso da aplicação) de `daysAgo` dias atrás. */
  private async startOfDay(daysAgo: number): Promise<Date> {
    const [row] = await this.db.query(
      `SELECT (date_trunc('day', now() AT TIME ZONE $1) - ($2 || ' days')::interval) AT TIME ZONE $1 AS start`,
      [TZ, String(daysAgo)],
    );
    return new Date(row.start);
  }
}

function round(n: number, digits = 3): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}
