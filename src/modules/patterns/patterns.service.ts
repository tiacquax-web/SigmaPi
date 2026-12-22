import { ForbiddenException, Injectable, Logger, NotFoundException, OnApplicationBootstrap } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { Cron } from '@nestjs/schedule';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { Metrics } from '../../common/enums.js';
import { Events, MeterReplacedEvent } from '../../common/events.js';
import { forEachTenant } from '../../common/tenancy/tenant-db.js';
import { withClusterLock } from '../../common/utils/cluster-lock.js';
import { APP_TIMEZONE } from '../../common/utils/timezone.js';
import { matches } from '../alerts/alert-condition.js';
import { AlertsService } from '../alerts/alerts.service.js';
import { AlertRule } from '../alerts/entities/alert-rule.entity.js';
import { allowedCondos } from '../auth/access.js';
import { Actor, CondominiumsService } from '../condominiums/condominiums.service.js';
import { loadSegments, seriesSql } from '../meters/meter-series.js';
import { DevicePattern } from './device-pattern.entity.js';
import { describeReason, DevicePatternProfile, evaluatePattern, HourValue, learnPattern, PATTERN_DEFAULTS, PatternEvaluation } from './pattern-math.js';

const TZ = APP_TIMEZONE;
const H = 3600 * 1000;
/** Sensibilidade padrão usada para mostrar a avaliação no painel. */
const DEFAULT_THRESHOLD = 2;

/** Menor variação que importa, por unidade (5 L de água, 0,05 kWh...). */
export function minScaleFor(unit: string): number {
  switch (unit.toLowerCase()) {
    case 'm3':
    case 'm³':
      return 0.005;
    case 'l':
      return 5;
    case 'kwh':
      return 0.05;
    default:
      return 0.005;
  }
}

interface Target {
  deviceId: string;
  kind: 'meter' | 'reservoir';
  unit: string;
  label: string;
  condominiumId: string | null;
  ignore: boolean;
  /** Medidor: métrica do totalizador e multiplicador. */
  metric?: string;
  multiplier?: number;
  /** Caixa: capacidade, altura e ajuste do sensor (para quem só manda cm). */
  capacityLiters?: number;
  heightCm?: number | null;
  sensorOffsetCm?: number;
}

interface HourRow {
  t: Date;
  /** Valor ao fim da hora. */
  v: number;
  /** Diferença para a hora anterior (só quando a hora anterior também foi medida). */
  diff: number | null;
}

/**
 * Padrão de consumo por dispositivo: aprende todo dia de madrugada e avalia a cada hora.
 * Os alertas saem pelas regras com métrica `pattern_score` (sensibilidade = limite da regra).
 */
@Injectable()
export class PatternsService implements OnApplicationBootstrap {
  private readonly logger = new Logger(PatternsService.name);

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly alerts: AlertsService,
    private readonly condos: CondominiumsService,
  ) {}

  onApplicationBootstrap() {
    if (process.env.NODE_ENV === 'test') return;
    // Primeiro deploy: não espera a madrugada para ter os padrões.
    setTimeout(() => {
      void withClusterLock(this.db, 'sigmapi:patterns-learn', () =>
        forEachTenant(this.db, async () => {
          const [{ missing }] = await this.db.query(
            `SELECT count(*)::int AS missing FROM (
               SELECT device_id FROM meters WHERE active AND device_id IS NOT NULL
               UNION SELECT device_id FROM reservoirs WHERE active AND device_id IS NOT NULL) d
              WHERE device_id NOT IN (SELECT device_id FROM device_patterns)`,
          );
          if (missing > 0) {
            await this.learnTenant();
            await this.evaluateTenant();
          }
        }, this.logger),
      ).catch((err) => this.logger.error(`Padrões na inicialização: ${err}`));
    }, 60_000).unref();
  }

  /** Reaprende os padrões todo dia às 03h30. */
  @Cron('0 30 3 * * *', { timeZone: TZ })
  async learnAll(): Promise<void> {
    await withClusterLock(this.db, 'sigmapi:patterns-learn', () => forEachTenant(this.db, () => this.learnTenant().then(() => undefined), this.logger));
  }

  /** Avalia a cada hora, logo depois de fechar a hora. */
  @Cron('0 7 * * * *', { timeZone: TZ })
  async evaluateAll(): Promise<void> {
    await withClusterLock(this.db, 'sigmapi:patterns-evaluate', () => forEachTenant(this.db, () => this.evaluateTenant(), this.logger));
  }

  // ------------------------------------------------------------ dispositivos

  private async targets(deviceIds?: string[]): Promise<Target[]> {
    const meters: {
      device_id: string;
      code: string;
      utility: string;
      unit: string;
      multiplier: number;
      settings: { ignoreAnomaly?: boolean; mainMeter?: boolean } | null;
      condominium_id: string | null;
      unit_label: string | null;
    }[] = await this.db.query(
      `SELECT m.device_id, m.code, m.utility, m.unit, m.multiplier, m.settings, u.condominium_id,
              CASE WHEN u.id IS NULL THEN NULL WHEN u.block = '' THEN u.number ELSE u.block || ' · ' || u.number END AS unit_label
         FROM meters m LEFT JOIN units u ON u.id = m.unit_id
        WHERE m.active AND m.device_id IS NOT NULL AND ($1::uuid[] IS NULL OR m.device_id = ANY($1::uuid[]))`,
      [deviceIds ?? null],
    );
    const reservoirs: { device_id: string; name: string; capacity_liters: number; height_cm: number | null; settings: { sensorOffsetCm?: number } | null; condominium_id: string | null }[] =
      await this.db.query(
        `SELECT device_id, name, capacity_liters, height_cm, settings, condominium_id FROM reservoirs
          WHERE active AND device_id IS NOT NULL AND ($1::uuid[] IS NULL OR device_id = ANY($1::uuid[]))`,
        [deviceIds ?? null],
      );
    return [
      ...meters.map((m) => ({
        deviceId: m.device_id,
        kind: 'meter' as const,
        unit: m.unit,
        label: m.unit_label ? `Unidade ${m.unit_label}` : `Medidor ${m.code}`,
        condominiumId: m.condominium_id,
        ignore: !!m.settings?.ignoreAnomaly,
        metric: m.utility === 'energy' ? Metrics.ENERGY : Metrics.VOLUME,
        multiplier: Number(m.multiplier ?? 1),
      })),
      ...reservoirs.map((r) => ({
        deviceId: r.device_id,
        kind: 'reservoir' as const,
        unit: 'L',
        label: `Caixa ${r.name}`,
        condominiumId: r.condominium_id,
        ignore: false,
        capacityLiters: Number(r.capacity_liters),
        heightCm: r.height_cm !== null ? Number(r.height_cm) : null,
        sensorOffsetCm: Number(r.settings?.sensorOffsetCm ?? 0),
      })),
    ];
  }

  /** Último valor de cada hora (no fuso da aplicação) e a diferença para a hora anterior. Só horas completas. */
  private async hourly(deviceIds: string[], metric: string, from: Date, to: Date): Promise<Map<string, HourRow[]>> {
    const out = new Map<string, HourRow[]>();
    if (!deviceIds.length) return out;
    const segments = await loadSegments(this.db, deviceIds, metric);
    const source = seriesSql({ segments: '$1', metric: '$2', time: (c) => `${c} >= $3::timestamptz - interval '1 hour' AND ${c} < $4` });
    const rows: { device_id: string; bucket: Date; v: number; diff: number | null; consecutive: boolean | null }[] = await this.db.query(
      `WITH b AS (
         SELECT device_id, time_bucket('1 hour'::interval, time, $5) AS bucket, last(value, time) AS v
           FROM ${source} r
          GROUP BY 1, 2
       )
       SELECT device_id, bucket, v,
              v - lag(v) OVER w AS diff,
              (bucket - lag(bucket) OVER w) = interval '1 hour' AS consecutive
         FROM b WINDOW w AS (PARTITION BY device_id ORDER BY bucket)
        ORDER BY device_id, bucket`,
      [JSON.stringify(segments), metric, from, to, TZ],
    );
    for (const r of rows) {
      const t = new Date(r.bucket);
      if (t.getTime() + H > to.getTime()) continue; // hora ainda aberta
      const list = out.get(r.device_id) ?? [];
      list.push({ t, v: Number(r.v), diff: r.consecutive && r.diff !== null ? Number(r.diff) : null });
      out.set(r.device_id, list);
    }
    return out;
  }

  /** Consumo por hora (medidores) ou saída de água em litros por hora (caixas) e o nível das caixas. */
  private async series(targets: Target[], from: Date, to: Date) {
    const consumption = new Map<string, HourValue[]>();
    const levels = new Map<string, HourValue[]>();
    const chunks = <T>(list: T[], n: number) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));

    const meters = targets.filter((t) => t.kind === 'meter');
    for (const metric of [Metrics.VOLUME, Metrics.ENERGY]) {
      for (const chunk of chunks(meters.filter((m) => m.metric === metric), 50)) {
        const rows = await this.hourly(chunk.map((m) => m.deviceId), metric, from, to);
        for (const m of chunk) {
          const list = (rows.get(m.deviceId) ?? []).filter((r) => r.diff !== null).map((r) => ({ t: r.t, value: Math.max(r.diff!, 0) * (m.multiplier ?? 1) }));
          consumption.set(m.deviceId, list);
        }
      }
    }

    const reservoirs = targets.filter((t) => t.kind === 'reservoir');
    for (const chunk of chunks(reservoirs, 50)) {
      const ids = chunk.map((r) => r.deviceId);
      const [pct, cm] = await Promise.all([this.hourly(ids, Metrics.LEVEL_PERCENT, from, to), this.hourly(ids, Metrics.LEVEL_CM, from, to)]);
      for (const r of chunk) {
        let rows = pct.get(r.deviceId) ?? [];
        if (!rows.length && r.heightCm) {
          const k = 100 / r.heightCm;
          rows = (cm.get(r.deviceId) ?? []).map((x) => ({ t: x.t, v: (x.v + (r.sensorOffsetCm ?? 0)) * k, diff: x.diff !== null ? x.diff * k : null }));
        }
        levels.set(r.deviceId, rows.map((x) => ({ t: x.t, value: Math.max(0, Math.min(100, x.v)) })));
        // Saída de água estimada: queda do nível na hora, em litros (enchimento pela bomba não conta).
        consumption.set(
          r.deviceId,
          rows.filter((x) => x.diff !== null).map((x) => ({ t: x.t, value: Math.max(-x.diff!, 0) / 100 * (r.capacityLiters ?? 0) })),
        );
      }
    }
    return { consumption, levels };
  }

  // ------------------------------------------------------------ aprendizado

  async learnTenant(deviceIds?: string[], now = new Date()): Promise<number> {
    const targets = await this.targets(deviceIds);
    if (!targets.length) return 0;
    const previous = new Map<string, DevicePatternProfile>(
      (await this.db.getRepository(DevicePattern).find({ select: { deviceId: true, profile: true } })).map((p) => [p.deviceId, p.profile]),
    );
    const from = new Date(now.getTime() - (PATTERN_DEFAULTS.windowDays + 1) * 24 * H);
    const { consumption, levels } = await this.series(targets, from, now);
    const repo = this.db.getRepository(DevicePattern);
    for (const t of targets) {
      const profile = learnPattern(consumption.get(t.deviceId) ?? [], { tz: TZ, now }, previous.get(t.deviceId), minScaleFor(t.unit), levels.get(t.deviceId));
      await repo.save({ deviceId: t.deviceId, kind: t.kind, unit: t.unit, status: profile.status, validDays: profile.validDays, adaptedSince: profile.adaptedSince, profile, learnedAt: now });
    }
    this.logger.log(`Padrões aprendidos: ${targets.length} dispositivo(s)`);
    return targets.length;
  }

  /** Trocou o aparelho: o padrão é da unidade, então o novo dispositivo já herda o histórico emendado. */
  @OnEvent(Events.METER_REPLACED, { async: true })
  async onMeterReplaced(e: MeterReplacedEvent): Promise<void> {
    try {
      if (e.retiredDeviceId) await this.db.getRepository(DevicePattern).delete({ deviceId: e.retiredDeviceId });
      if (e.deviceId) await this.learnTenant([e.deviceId]);
    } catch (err) {
      this.logger.error(`Padrão após troca de medidor: ${err}`);
    }
  }

  // ------------------------------------------------------------ avaliação

  async evaluateTenant(now = new Date()): Promise<void> {
    const repo = this.db.getRepository(DevicePattern);
    const patterns = await repo.find();
    if (!patterns.length) return;
    const targets = new Map((await this.targets(patterns.map((p) => p.deviceId))).map((t) => [t.deviceId, t]));
    const from = new Date(now.getTime() - 30 * H);
    const { consumption, levels } = await this.series([...targets.values()], from, now);

    const evaluations = new Map<string, PatternEvaluation>();
    for (const p of patterns) {
      const t = targets.get(p.deviceId);
      if (!t) continue;
      const lv = levels.get(p.deviceId);
      const e = evaluatePattern(p.profile, consumption.get(p.deviceId) ?? [], now, TZ, DEFAULT_THRESHOLD, lv?.length ? { t: lv[lv.length - 1].t, value: lv[lv.length - 1].value } : null);
      evaluations.set(p.deviceId, e);
      await repo.update({ deviceId: p.deviceId }, { evaluation: e });
    }

    const rules = (await this.alerts.enabledRules()).filter((r) => r.metric === Metrics.PATTERN_SCORE);
    const scopes = new Map<string, Set<string>>();
    for (const id of new Set(rules.map((r) => r.condominiumId).filter((x): x is string => !!x))) scopes.set(id, new Set(await this.condos.deviceIds(id)));
    for (const rule of rules) {
      for (const p of patterns) {
        const t = targets.get(p.deviceId);
        const e = evaluations.get(p.deviceId);
        if (!t || !e) continue;
        if (rule.deviceId && rule.deviceId !== p.deviceId) continue;
        if (!rule.deviceId && rule.deviceKind && rule.deviceKind !== t.kind) continue;
        if (rule.condominiumId && !scopes.get(rule.condominiumId)?.has(p.deviceId)) continue;
        try {
          await this.apply(rule, t, e, now);
        } catch (err) {
          this.logger.error(`Erro ao avaliar regra de padrão ${rule.id}: ${err}`);
        }
      }
    }
  }

  private async apply(rule: AlertRule, t: Target, e: PatternEvaluation, now: Date) {
    const hits = t.ignore ? [] : e.reasons.filter((r) => matches(rule.condition, r.score, rule.threshold));
    const active = await this.alerts.findActive(rule.id, t.deviceId);
    if (hits.length && !active) {
      const text = hits.map((r) => describeReason(r, t.unit)).join('; ');
      await this.alerts.open(rule, t.deviceId, Math.max(...hits.map((r) => r.score)), `${rule.name}: ${t.label} ${text}`, now, rule.condominiumId ?? t.condominiumId);
    } else if (!hits.length && active && rule.autoResolve) {
      await this.alerts.resolve(active.id);
    }
  }

  // ------------------------------------------------------------ consulta

  /** Padrão do dispositivo, a avaliação mais recente e o consumo de hoje por hora (para o gráfico). */
  async forDevice(deviceId: string, actor?: Actor) {
    const allowed = allowedCondos(actor);
    if (allowed && !(await this.condos.deviceIdsOf(allowed)).includes(deviceId)) {
      throw new ForbiddenException('Seu acesso não inclui este dispositivo');
    }
    const [target] = await this.targets([deviceId]);
    if (!target) throw new NotFoundException('Dispositivo sem medidor ou caixa d’água ativa');
    const p = await this.db.getRepository(DevicePattern).findOne({ where: { deviceId } });
    const now = new Date();
    const { consumption, levels } = await this.series([target], new Date(now.getTime() - 26 * H), now);
    const evaluation = p?.evaluation ?? null;
    return {
      deviceId,
      kind: target.kind,
      unit: target.unit,
      timezone: TZ,
      requirements: {
        minDays: PATTERN_DEFAULTS.minDays,
        minHoursPerDay: PATTERN_DEFAULTS.minHoursPerDay,
        windowDays: PATTERN_DEFAULTS.windowDays,
        halfLifeDays: PATTERN_DEFAULTS.halfLifeDays,
        minDaysAfterChange: PATTERN_DEFAULTS.minDaysAfterChange,
      },
      learnedAt: p?.learnedAt ?? null,
      pattern: p?.profile ?? null,
      evaluation: evaluation ? { ...evaluation, reasons: evaluation.reasons.map((r) => ({ ...r, text: describeReason(r, target.unit) })) } : null,
      recent: consumption.get(deviceId) ?? [],
      recentLevels: levels.get(deviceId) ?? [],
    };
  }
}
