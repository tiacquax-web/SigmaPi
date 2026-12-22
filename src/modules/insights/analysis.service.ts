import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import { Metrics, MeterUtility } from '../../common/enums.js';
import { APP_TIMEZONE } from '../../common/utils/timezone.js';
import { cycleStart, startOfLocalDay, zonedMidnight } from '../../common/utils/zoned.js';
import { Condominium, resolveCondoSettings } from '../condominiums/entities/condominium.entity.js';
import { Unit, unitLabel } from '../condominiums/entities/unit.entity.js';
import { Meter } from '../meters/entities/meter.entity.js';
import { loadSegments, seriesSql } from '../meters/meter-series.js';
import { ConsumptionService } from '../reports/consumption.service.js';
import { Reservoir } from '../reservoirs/entities/reservoir.entity.js';
import { levelParams, levelPercentSql } from '../reservoirs/level-sql.js';
import { dayKey, daysBetween, median, movingAverage, pctChange, projectCycle, rankFlags, round, sum } from './analysis-math.js';
import { InsightsService } from './insights.service.js';

const TZ = APP_TIMEZONE;
const DAY = 24 * 3600_000;
/** Perfil por hora e vazão mínima noturna usam no máximo os últimos 35 dias do período. */
const HOURLY_MAX_DAYS = 35;

export interface AnalysisParams {
  from?: Date;
  to?: Date;
  condominiumId?: string;
  utility?: MeterUtility;
}

interface Scoped {
  meter: Meter;
  deviceId: string;
  /** Fator para a unidade de exibição (multiplicador do medidor; litros viram m³). */
  k: number;
  unit?: Unit;
  condo?: Condominium;
}

/**
 * Análises de consumo e de reservatórios para um período: comparativos, tendência,
 * perfil por hora, vazão mínima noturna, ranking das unidades, balanço do medidor geral,
 * custo estimado, previsão do ciclo e comportamento dos reservatórios.
 */
@Injectable()
export class AnalysisService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    @InjectRepository(Meter) private readonly meters: Repository<Meter>,
    @InjectRepository(Reservoir) private readonly reservoirs: Repository<Reservoir>,
    @InjectRepository(Condominium) private readonly condos: Repository<Condominium>,
    @InjectRepository(Unit) private readonly units: Repository<Unit>,
    private readonly consumption: ConsumptionService,
    private readonly insights: InsightsService,
  ) {}

  async analysis(p: AnalysisParams, actor?: { condominiumId?: string | null }) {
    if (actor?.condominiumId) {
      if (p.condominiumId && p.condominiumId !== actor.condominiumId) throw new ForbiddenException('Acesso restrito ao seu condomínio');
      p = { ...p, condominiumId: actor.condominiumId };
    }
    const utility = p.utility ?? MeterUtility.WATER;
    const now = new Date();
    const to = p.to && p.to < now ? p.to : now;
    const from = p.from ?? startOfLocalDay(to, TZ, 29);
    const len = to.getTime() - from.getTime();
    const prevFrom = new Date(from.getTime() - len);
    /** Dias do período (fracionário: hoje ainda não acabou), para médias diárias. */
    const periodDays = Math.max(len / DAY, 1 / 24);

    // ---------------------------------------------------------------- escopo
    const condoList = await this.condos.find({ where: p.condominiumId ? { id: p.condominiumId } : {} });
    if (p.condominiumId && !condoList.length) throw new NotFoundException('Condomínio não encontrado');
    const condoById = new Map(condoList.map((c) => [c.id, c]));
    const unitList = condoList.length ? await this.units.find({ where: { condominiumId: In(condoList.map((c) => c.id)) } }) : [];
    const unitById = new Map(unitList.map((u) => [u.id, u]));
    const allMeters = await this.meters.find({ where: { active: true, utility } });
    const scoped: Scoped[] = allMeters
      .filter((m) => m.deviceId && (!p.condominiumId || (m.unitId && unitById.has(m.unitId))))
      .map((m) => {
        const unit = m.unitId ? unitById.get(m.unitId) : undefined;
        const k = (m.multiplier ?? 1) * (m.unit?.toLowerCase() === 'l' ? 0.001 : 1);
        return { meter: m, deviceId: m.deviceId!, k, unit, condo: unit ? condoById.get(unit.condominiumId) : undefined };
      });
    const units = scoped.filter((s) => !s.meter.settings?.mainMeter);
    const mains = scoped.filter((s) => s.meter.settings?.mainMeter);
    const displayUnit = utility === MeterUtility.ENERGY ? 'kWh' : 'm3';
    const kOf = new Map(scoped.map((s) => [s.deviceId, s.k]));

    // ---------------------------------------------------------------- consumo diário
    const ids = scoped.map((s) => s.deviceId);
    const [cur, prev] = await Promise.all([
      this.consumption.byBucket(ids, from, to, '1 day'),
      this.consumption.byBucket(ids, prevFrom, from, '1 day'),
    ]);
    const perDevice = (points: typeof cur) => {
      const m = new Map<string, number>();
      for (const pt of points) m.set(pt.deviceId, (m.get(pt.deviceId) ?? 0) + pt.consumption * (kOf.get(pt.deviceId) ?? 1));
      return m;
    };
    const perDay = (points: typeof cur, only: Set<string>) => {
      const m = new Map<string, number>();
      for (const pt of points) {
        if (!only.has(pt.deviceId)) continue;
        const key = dayKey(new Date(pt.bucket), TZ);
        m.set(key, (m.get(key) ?? 0) + pt.consumption * (kOf.get(pt.deviceId) ?? 1));
      }
      return m;
    };
    const unitIds = new Set(units.map((s) => s.deviceId));
    const curByDevice = perDevice(cur);
    const prevByDevice = perDevice(prev);
    const curByDay = perDay(cur, unitIds);
    const prevByDay = perDay(prev, unitIds);
    const days = daysBetween(from, to, TZ);
    const prevDays = daysBetween(prevFrom, from, TZ);
    const dailyValues = days.map((d) => (curByDay.has(d) ? round(curByDay.get(d)!) : null));
    const avg7 = movingAverage(dailyValues, 7);
    const daily = days.map((d, i) => ({
      date: d,
      value: dailyValues[i],
      previous: prevDays[i] !== undefined && prevByDay.has(prevDays[i]) ? round(prevByDay.get(prevDays[i])!) : null,
      avg7: avg7[i],
    }));

    const total = round(sum(units.map((s) => curByDevice.get(s.deviceId))));
    const previousTotal = round(sum(units.map((s) => prevByDevice.get(s.deviceId))));
    const reporting = units.filter((s) => curByDevice.has(s.deviceId)).length;
    const daysWithData = dailyValues.filter((v) => v !== null).length;
    const peak = daily.reduce<{ date: string; value: number } | null>((best, d) => (d.value !== null && (!best || d.value > best.value) ? { date: d.date, value: d.value } : best), null);

    // ---------------------------------------------------------------- perfil por hora e madrugada
    const hourlyFrom = new Date(Math.max(from.getTime(), to.getTime() - HOURLY_MAX_DAYS * DAY));
    const hourly = await this.hourlyAnalysis(units, hourlyFrom, to);

    // ---------------------------------------------------------------- ranking
    const leakDefault = resolveCondoSettings(undefined).leakMinLitersPerHour;
    const totals = units.map((s) => curByDevice.get(s.deviceId)).filter((v): v is number => v !== undefined);
    const med = median(totals);
    const ranking = units
      .map((s) => {
        const t = curByDevice.has(s.deviceId) ? round(curByDevice.get(s.deviceId)!) : null;
        const pv = prevByDevice.has(s.deviceId) ? round(prevByDevice.get(s.deviceId)!) : null;
        const nightBase = hourly.nightBaseByDevice.get(s.deviceId) ?? null;
        const leakMin = (s.condo ? resolveCondoSettings(s.condo.settings).leakMinLitersPerHour : leakDefault) / 1000;
        const ignoreLeak = !!s.meter.settings?.ignoreLeak;
        return {
          meterId: s.meter.id,
          deviceId: s.deviceId,
          code: s.meter.code,
          name: s.meter.name,
          unitId: s.unit?.id ?? null,
          unitLabel: s.unit ? unitLabel(s.unit) : s.meter.consumerUnit,
          condominiumId: s.condo?.id ?? null,
          condominium: s.condo?.name ?? s.meter.groupName,
          total: t,
          previous: pv,
          variationPercent: pctChange(t, pv),
          share: t !== null && total > 0 ? round((t / total) * 100, 1) : null,
          dailyAverage: t !== null ? round(t / periodDays) : null,
          nightBase: nightBase !== null ? round(nightBase, 4) : null,
          flags: rankFlags({ total: t, previous: pv, nightBase: ignoreLeak ? null : nightBase }, { median: med, leakMin }),
        };
      })
      .sort((a, b) => (b.total ?? -1) - (a.total ?? -1));

    // ---------------------------------------------------------------- por condomínio, custo e balanço
    const condoRows = condoList.map((c) => {
      const mine = units.filter((s) => s.condo?.id === c.id);
      const t = round(sum(mine.map((s) => curByDevice.get(s.deviceId))));
      const pv = round(sum(mine.map((s) => prevByDevice.get(s.deviceId))));
      const unitCount = new Set(mine.map((s) => s.unit?.id)).size;
      const tariff = tariffOf(c, utility);
      const main = mains.filter((s) => s.condo?.id === c.id);
      const mainTotal = main.length ? round(sum(main.map((s) => curByDevice.get(s.deviceId)))) : null;
      return {
        id: c.id,
        name: c.name,
        units: unitCount,
        meters: mine.length,
        total: t,
        previous: pv,
        variationPercent: pctChange(t, pv),
        perUnitDaily: unitCount ? round(t / unitCount / periodDays, 4) : null,
        tariff,
        cost: tariff !== null ? round(t * tariff, 2) : null,
        mainTotal,
        unaccounted: mainTotal !== null ? round(mainTotal - t) : null,
        unaccountedPercent: mainTotal ? round(((mainTotal - t) / mainTotal) * 100, 1) : null,
        billingDay: c.billingDay ?? 1,
      };
    });
    const withCost = condoRows.filter((c) => c.cost !== null);
    const cost = withCost.length ? round(sum(withCost.map((c) => c.cost)), 2) : null;

    // ---------------------------------------------------------------- previsão do ciclo atual
    const billingDay = p.condominiumId ? (condoById.get(p.condominiumId)?.billingDay ?? 1) : 1;
    const forecast = await this.cycleForecast(units, now, billingDay);

    // ---------------------------------------------------------------- vazamentos (perda)
    const leakLossDaily = round(sum(ranking.filter((r) => r.flags.includes('vazamento')).map((r) => (r.nightBase ?? 0) * 24)));

    // ---------------------------------------------------------------- reservatórios
    const reservoirs = await this.reservoirAnalysis(p.condominiumId, from, to);

    const unitCount = new Set(units.map((s) => s.unit?.id ?? s.meter.id)).size;
    return {
      generatedAt: now,
      period: { from, to, days: days.length },
      previousPeriod: { from: prevFrom, to: from },
      scope: { condominiumId: p.condominiumId ?? null, utility, unit: displayUnit },
      kpis: {
        total,
        previousTotal,
        variationPercent: pctChange(total, previousTotal),
        dailyAverage: daysWithData ? round(total / periodDays) : null,
        perUnitDaily: unitCount && daysWithData ? round(total / unitCount / periodDays, 4) : null,
        peakDay: peak,
        cost,
        leakLossDaily,
        metersTotal: units.length,
        metersReporting: reporting,
        mainMeters: mains.length,
      },
      forecast,
      daily,
      hourlyProfile: hourly.profile,
      heatmap: hourly.heatmap,
      nightFlow: hourly.nightFlow,
      hourlyWindow: { from: hourlyFrom, to },
      ranking,
      condominiums: condoRows,
      reservoirs,
    };
  }

  /**
   * Consumo hora a hora (somado entre os medidores): perfil médio por hora em dias úteis
   * e fim de semana, mapa de calor dia da semana x hora e vazão mínima noturna (2h–5h).
   */
  private async hourlyAnalysis(list: Scoped[], from: Date, to: Date) {
    const empty = { profile: [] as { hour: number; weekday: number | null; weekend: number | null }[], heatmap: [] as { dow: number; hour: number; value: number }[], nightFlow: [] as { date: string; value: number }[], nightBaseByDevice: new Map<string, number>() };
    if (!list.length) return empty;
    const ids = list.map((s) => s.deviceId);
    const ks = list.map((s) => s.k);
    const segments = await loadSegments(this.db, ids, Metrics.VOLUME);
    const source = seriesSql({ segments: '$7', metric: '$3', time: (c) => `${c} >= $4::timestamptz - interval '1 hour' AND ${c} < $6` });
    const cte = `
      WITH f AS (SELECT * FROM unnest($1::uuid[], $2::float8[]) AS f(device_id, k)),
      b AS (
        SELECT r.device_id, time_bucket('1 hour'::interval, r.time, $5) AS bucket, last(r.value, r.time) AS v
          FROM ${source} r
         GROUP BY 1, 2
      ), h AS (
        SELECT b.device_id, b.bucket, (b.bucket AT TIME ZONE $5) AS local,
               GREATEST(b.v - lag(b.v) OVER w, 0) * f.k AS c,
               b.bucket - lag(b.bucket) OVER w AS gap
          FROM b JOIN f ON f.device_id = b.device_id
        WINDOW w AS (PARTITION BY b.device_id ORDER BY b.bucket)
      ), hh AS (
        SELECT * FROM h WHERE c IS NOT NULL AND gap = interval '1 hour' AND bucket >= $4::timestamptz
      )`;
    const args = [ids, ks, Metrics.VOLUME, from, TZ, to, JSON.stringify(segments)];
    const [byHour, night, nightDevice] = await Promise.all([
      this.db.query(
        `${cte}, tot AS (SELECT bucket, min(local) AS local, sum(c) AS c FROM hh GROUP BY bucket)
         SELECT extract(isodow FROM local)::int AS dow, extract(hour FROM local)::int AS hour, avg(c)::float AS value
           FROM tot GROUP BY 1, 2`,
        args,
      ),
      this.db.query(
        `${cte}, tot AS (SELECT bucket, min(local) AS local, sum(c) AS c FROM hh GROUP BY bucket)
         SELECT to_char(local, 'YYYY-MM-DD') AS date, min(c)::float AS value, count(*)::int AS n
           FROM tot WHERE extract(hour FROM local) BETWEEN 2 AND 4 GROUP BY 1 ORDER BY 1`,
        args,
      ),
      // Vazão de base de cada medidor: menor consumo horário da madrugada nas últimas 3 noites.
      this.db.query(
        `${cte}
         SELECT device_id, min(c)::float AS base, count(*)::int AS n
           FROM hh WHERE extract(hour FROM local) BETWEEN 2 AND 4 AND bucket > $6::timestamptz - interval '3 days'
          GROUP BY 1`,
        args,
      ),
    ]);
    const cell = new Map<string, number>(byHour.map((r: { dow: number; hour: number; value: number }) => [`${r.dow}|${r.hour}`, r.value]));
    const avgOf = (dows: number[], hour: number) => {
      const v = dows.map((d) => cell.get(`${d}|${hour}`)).filter((x): x is number => x !== undefined);
      return v.length ? round(v.reduce((a, b) => a + b, 0) / v.length, 4) : null;
    };
    return {
      profile: Array.from({ length: 24 }, (_, hour) => ({ hour, weekday: avgOf([1, 2, 3, 4, 5], hour), weekend: avgOf([6, 7], hour) })),
      heatmap: byHour.map((r: { dow: number; hour: number; value: number }) => ({ dow: r.dow % 7, hour: r.hour, value: round(r.value, 4) })),
      nightFlow: night.filter((r: { n: number }) => r.n >= 2).map((r: { date: string; value: number }) => ({ date: r.date, value: round(r.value, 4) })),
      nightBaseByDevice: new Map<string, number>(nightDevice.filter((r: { n: number }) => r.n >= 6).map((r: { device_id: string; base: number }) => [r.device_id, r.base])),
    };
  }

  /** Ciclo atual (do dia de leitura até agora): consumido, média dos últimos 14 dias e previsão do fechamento. */
  private async cycleForecast(list: Scoped[], now: Date, billingDay: number) {
    const start = cycleStart(now, TZ, billingDay);
    const sd = localParts(start);
    const end = zonedMidnight(sd.y, sd.m + 1, sd.d, TZ);
    const recentFrom = startOfLocalDay(now, TZ, 14);
    const todayStart = startOfLocalDay(now, TZ, 0);
    const ids = list.map((s) => s.deviceId);
    const k = new Map(list.map((s) => [s.deviceId, s.k]));
    const [cyc, recent] = await Promise.all([this.consumption.byBucket(ids, start, now, '1 day'), this.consumption.byBucket(ids, recentFrom, todayStart, '1 day')]);
    const toDate = round(sum(cyc.map((p) => p.consumption * (k.get(p.deviceId) ?? 1))));
    const recentDays = new Set(recent.map((p) => dayKey(new Date(p.bucket), TZ))).size;
    const recentAvg = recentDays ? sum(recent.map((p) => p.consumption * (k.get(p.deviceId) ?? 1))) / recentDays : null;
    const elapsed = (now.getTime() - start.getTime()) / DAY;
    const totalDays = Math.round((end.getTime() - start.getTime()) / DAY);
    return {
      cycleStart: start,
      cycleEnd: end,
      billingDay,
      toDate,
      recentDailyAverage: recentAvg !== null ? round(recentAvg) : null,
      projected: projectCycle(toDate, recentAvg, elapsed, totalDays),
      elapsedDays: round(elapsed, 1),
      totalDays,
    };
  }

  /**
   * Reservatórios no período: nível médio/mín./máx., tempo abaixo do mínimo, quantas vezes
   * encheu, volume que saiu e entrou (pela variação do nível × capacidade) e autonomia atual.
   */
  private async reservoirAnalysis(condominiumId: string | undefined, from: Date, to: Date) {
    const list = (await this.reservoirs.find({ where: condominiumId ? { condominiumId, active: true } : { active: true } })).filter((r) => r.deviceId);
    if (!list.length) return [];
    const [ids, heights, offsets] = levelParams(list);
    const rows: Record<string, number | string>[] = await this.db.query(
      `WITH f AS (SELECT * FROM unnest($1::uuid[], $2::float8[]) AS f(device_id, min_level)),
       b AS (
         SELECT device_id, time_bucket('15 minutes'::interval, time) AS bucket, avg(value) AS v
           FROM ${levelPercentSql({ ids: '$1', heights: '$3', offsets: '$4', time: 'r.time >= $5 AND r.time < $6' })} lv
          GROUP BY 1, 2
       ), d AS (
         SELECT device_id, bucket, v, v - lag(v) OVER w AS dv FROM b WINDOW w AS (PARTITION BY device_id ORDER BY bucket)
       ), e AS (
         SELECT d.*, lag(dv) OVER (PARTITION BY device_id ORDER BY bucket) AS pdv FROM d
       )
       SELECT e.device_id, avg(v)::float AS avg, min(v)::float AS min, max(v)::float AS max, count(*)::int AS n,
              count(*) FILTER (WHERE v < f.min_level)::int AS below,
              coalesce(-sum(dv) FILTER (WHERE dv < 0), 0)::float AS out_pct,
              coalesce(sum(dv) FILTER (WHERE dv > 0), 0)::float AS in_pct,
              count(*) FILTER (WHERE dv > 0.5 AND coalesce(pdv, 0) <= 0.5)::int AS refills
         FROM e JOIN f ON f.device_id = e.device_id
        GROUP BY e.device_id`,
      [ids, list.map((r) => r.minLevelPercent), heights, offsets, from, to],
    );
    const forecast = new Map((await this.insights.reservoirForecast()).map((f) => [f.reservoirId, f]));
    const byDevice = new Map(rows.map((r) => [r.device_id as string, r]));
    const periodDays = Math.max((to.getTime() - from.getTime()) / DAY, 1 / 24);
    return list.map((r) => {
      const s = byDevice.get(r.deviceId!);
      const n = s ? Number(s.n) : 0;
      const fc = forecast.get(r.id);
      return {
        reservoirId: r.id,
        name: r.name,
        capacityLiters: r.capacityLiters,
        minLevelPercent: r.minLevelPercent,
        levelPercent: fc?.levelPercent ?? null,
        status: fc?.status ?? 'sem_dados',
        hoursToMinimum: fc?.hoursToMinimum ?? null,
        avgLevel: s ? round(Number(s.avg), 1) : null,
        minLevel: s ? round(Number(s.min), 1) : null,
        maxLevel: s ? round(Number(s.max), 1) : null,
        hoursBelowMin: s ? round(Number(s.below) * 0.25, 1) : null,
        timeBelowMinPercent: n ? round((Number(s!.below) / n) * 100, 1) : null,
        refills: s ? Number(s.refills) : null,
        outflowLitersPerDay: s ? Math.round(((Number(s.out_pct) / 100) * r.capacityLiters) / periodDays) : null,
        inflowLitersPerDay: s ? Math.round(((Number(s.in_pct) / 100) * r.capacityLiters) / periodDays) : null,
      };
    });
  }
}

function tariffOf(c: Condominium, utility: MeterUtility): number | null {
  const s = c.settings ?? {};
  const v = utility === MeterUtility.ENERGY ? s.energyTariff : utility === MeterUtility.GAS ? s.gasTariff : s.waterTariff;
  return typeof v === 'number' && v > 0 ? v : null;
}

function localParts(t: Date) {
  const [y, m, d] = dayKey(t, TZ).split('-').map(Number);
  return { y, m, d };
}
