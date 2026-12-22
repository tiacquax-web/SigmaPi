import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, IsNull, Not, Repository } from 'typeorm';
import { APP_TIMEZONE } from '../../common/utils/timezone.js';
import { BrandingService } from '../branding/branding.service.js';
import { CondominiumsService } from '../condominiums/condominiums.service.js';
import { type BreakdownItem, estimateCharge } from '../billing/billing-math.js';
import { BillingDocumentsService } from '../billing/billing-documents.service.js';
import { BillingService } from '../billing/billing.service.js';
import type { Condominium } from '../condominiums/entities/condominium.entity.js';
import { SelfReadingService } from '../field/self-reading.service.js';
import type { Meter } from '../meters/entities/meter.entity.js';
import { friendly } from '../mobile/push-rules.js';
import { RESIDENT_ALERT_SQL } from './resident-alerts.js';
import { ConsumptionService } from '../reports/consumption.service.js';
import { clip, cycleAt, forecast, goalStatus, ownsCycle, Range } from './resident-math.js';
import { RESIDENT_UTILITIES, ResidentUtility, UnitResident } from './unit-resident.entity.js';

const DAY = 86_400_000;
/** Ciclos anteriores que entram na média. */
const AVERAGE_CYCLES = 3;
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const r2 = (v: number) => Math.round(v * 100) / 100;

export interface PortalActor {
  id: string | null;
}

interface BillRow {
  id: string;
  cycleId: string;
  utility: ResidentUtility;
  reference: string;
  from: Date;
  to: Date;
  dueDate: string | null;
  consumption: number | null;
  unit: string;
  total: number;
  breakdown: BreakdownItem[];
  /** Parte do consumo veio da média ou foi informada, sem leitura. */
  estimated: boolean;
}

interface Stay {
  row: UnitResident;
  unit: Awaited<ReturnType<CondominiumsService['getUnit']>>;
  condo: Condominium;
  meters: Map<ResidentUtility, Meter[]>;
}

/**
 * O que o morador vê. Toda consulta parte de uma moradia (unit_residents) do próprio usuário e é
 * cortada no período dela; nenhuma rota aceita id de unidade ou de condomínio.
 */
@Injectable()
export class PortalService {
  constructor(
    @InjectRepository(UnitResident) private readonly repo: Repository<UnitResident>,
    @InjectDataSource() private readonly db: DataSource,
    private readonly condos: CondominiumsService,
    private readonly consumption: ConsumptionService,
    private readonly branding: BrandingService,
    private readonly selfReading: SelfReadingService,
    private readonly billing: BillingService,
    private readonly billingDocs: BillingDocumentsService,
  ) {}

  async stays(actor: PortalActor) {
    const rows = actor.id ? await this.repo.find({ where: { userId: actor.id, acceptedAt: Not(IsNull()) }, order: { startsAt: 'DESC' } }) : [];
    const now = new Date();
    const list = await Promise.all(
      rows.map(async (r) => {
        const unit = await this.condos.getUnit(r.unitId);
        return { id: r.id, unitLabel: unit.label, condominiumName: unit.condominium?.name ?? '', startsAt: r.startsAt, endsAt: r.endsAt, current: !r.endsAt || r.endsAt > now, brand: await this.brand(unit.condominiumId) };
      }),
    );
    return list.sort((a, b) => Number(b.current) - Number(a.current));
  }

  private async brand(condominiumId: string) {
    const b = await this.branding.forCondominium(condominiumId);
    return { productName: b.displayName, logoUrl: b.logoUrl, primaryColor: b.primaryColor, supportEmail: b.supportEmail, supportPhone: b.supportPhone };
  }

  /** Moradia do próprio usuário. De outra pessoa é como se não existisse. */
  private async stay(id: string, actor: PortalActor): Promise<Stay> {
    const row = actor.id ? await this.repo.findOne({ where: { id, userId: actor.id, acceptedAt: Not(IsNull()) } }) : null;
    if (!row) throw new NotFoundException('Unidade não encontrada no seu acesso');
    return this.load(row);
  }

  async load(row: UnitResident): Promise<Stay> {
    const unit = await this.condos.getUnit(row.unitId);
    const meters = new Map<ResidentUtility, Meter[]>();
    for (const u of RESIDENT_UTILITIES) {
      const own = unit.meters.filter((m) => m.active && !m.settings?.mainMeter && (m.utility as string) === u);
      if (own.length) meters.set(u, own);
    }
    return { row, unit, condo: unit.condominium!, meters };
  }

  private async volume(meters: Meter[], range: Range | null) {
    if (!range) return null;
    const per = [...(await this.condos.meterPeriod(meters, range.from, range.to)).values()];
    const known = per.filter((p) => p.consumption !== null);
    const last = per.reduce<Date | null>((d, p) => (p.final && (!d || p.final.time > d) ? p.final.time : d), null);
    return { consumption: known.length ? r3(known.reduce((n, p) => n + p.consumption!, 0)) : null, lastReading: last && last > range.from ? last : null, per };
  }

  /** Consumo do ciclo, previsão, meta e custo estimado de cada tipo de medição da unidade. */
  async utilities(s: Stay, now = new Date()) {
    const billingDay = s.condo.billingDay ?? 1;
    // Quem já saiu vê o último ciclo em que morou.
    const ref = s.row.endsAt && s.row.endsAt < now ? new Date(s.row.endsAt.getTime() - 1) : now;
    const cycle = cycleAt(ref, APP_TIMEZONE, billingDay);
    const range = clip(cycle, s.row, now);
    return Promise.all(
      [...s.meters].map(async ([utility, meters]) => {
        const [cur, cost] = await Promise.all([this.volume(meters, range), this.pricing(s, utility)]);
        const past: { consumption: number; days: number; partial: boolean }[] = [];
        for (let i = 1; i <= AVERAGE_CYCLES; i++) {
          const full = cycleAt(ref, APP_TIMEZONE, billingDay, i);
          const r = clip(full, s.row, now);
          if (!r) break;
          const v = await this.volume(meters, r);
          if (v?.consumption != null && v.lastReading) past.push({ consumption: v.consumption, days: (r.to.getTime() - r.from.getTime()) / DAY, partial: r.from > full.from });
        }
        const days = past.reduce((n, p) => n + p.days, 0);
        const dailyAverage = days >= 5 ? past.reduce((n, p) => n + p.consumption, 0) / days : null;
        // Medidor lido uma vez por mês: sem leitura no ciclo, zero não é consumo, é falta de leitura.
        const consumption = cur?.lastReading ? cur.consumption : null;
        const ended = !!s.row.endsAt && s.row.endsAt <= now;
        const expected = ended || !range ? null : forecast({ cycle, from: range.from, lastReading: cur?.lastReading ?? null, consumption, dailyAverage, now });
        const goal = s.row.goals?.[utility] ?? null;
        return {
          utility,
          unit: meters[0].unit,
          cycle,
          from: range?.from ?? cycle.from,
          consumption,
          lastReading: cur?.lastReading ?? null,
          previous: past[0] && !past[0].partial ? past[0].consumption : null,
          dailyAverage: dailyAverage === null ? null : r3(dailyAverage),
          forecast: expected,
          cost: { current: cost(consumption)?.consumption ?? null, forecast: cost(expected?.volume ?? null)?.total ?? null },
          goal: goal === null ? null : { value: goal, status: goalStatus(goal, consumption, expected) },
          meters: meters.map((m) => {
            const p = cur?.per[meters.indexOf(m)];
            return { code: m.code, reading: p?.final && range && p.final.time > range.from ? p.final : null };
          }),
        };
      }),
    );
  }

  /**
   * Quanto custa um consumo ainda não fechado: pela regra da cobrança individual ou, sem ela, pela tarifa
   * dos ajustes do condomínio. Sem nenhuma das duas, sem valor.
   */
  private async pricing(s: Stay, utility: ResidentUtility): Promise<(volume: number | null) => { consumption: number; total: number } | null> {
    const base = await this.billing.estimateBase(s.condo.id, utility);
    const tariff = { water: s.condo.settings?.waterTariff, gas: s.condo.settings?.gasTariff, energy: s.condo.settings?.energyTariff }[utility];
    return (volume) => {
      if (volume === null) return null;
      const billed = base && estimateCharge(volume, base);
      if (billed) return billed;
      return tariff ? { consumption: r2(volume * tariff), total: r2(volume * tariff) } : null;
    };
  }

  async summary(id: string, actor: PortalActor) {
    const s = await this.stay(id, actor);
    const current = !s.row.endsAt || s.row.endsAt > new Date();
    const [utilities, alerts, selfReading] = await Promise.all([this.utilities(s), this.alerts(s), current ? this.selfReading.pendingFor(s.unit.id) : null]);
    return { utilities, alerts, selfReading };
  }

  /** Avisos da unidade que interessam a quem mora nela (vazamento e consumo alto), não falhas do equipamento. */
  private alerts(s: Stay) {
    return this.db
      .query(
        `SELECT a.id, a.severity, a.status, a.message, a.triggered_at AS "triggeredAt", a.resolved_at AS "resolvedAt"
           FROM alerts a JOIN meters m ON m.device_id = a.device_id LEFT JOIN alert_rules r ON r.id = a.rule_id
          WHERE m.unit_id = $1 AND a.triggered_at >= $2 AND a.triggered_at < coalesce($3::timestamptz, 'infinity')
            AND a.triggered_at > now() - interval '30 days' AND ${RESIDENT_ALERT_SQL}
            -- Rádio reaproveitado: alerta de quando ele estava no medidor de outra unidade não aparece aqui.
            AND NOT EXISTS (SELECT 1 FROM meter_replacements x WHERE x.new_device_id = a.device_id AND x.replaced_at > a.triggered_at)
          ORDER BY a.triggered_at DESC LIMIT 10`,
        [s.unit.id, s.row.startsAt, s.row.endsAt],
      )
      .then((rows: { message: string }[]) => rows.map((a) => ({ ...a, message: friendly(a.message) })));
  }

  /** Um ciclo dia a dia. `back` = quantos ciclos atrás. */
  async cycle(id: string, back: number, actor: PortalActor) {
    const s = await this.stay(id, actor);
    const now = new Date();
    const billingDay = s.condo.billingDay ?? 1;
    const ref = s.row.endsAt && s.row.endsAt < now ? new Date(s.row.endsAt.getTime() - 1) : now;
    const cycle = cycleAt(ref, APP_TIMEZONE, billingDay, back);
    const range = clip(cycle, s.row, now);
    const older = clip(cycleAt(ref, APP_TIMEZONE, billingDay, back + 1), s.row, now) !== null;
    return {
      cycle,
      range,
      hasOlder: older,
      utilities: await Promise.all(
        [...s.meters].map(async ([utility, meters]) => {
          const linked = meters.filter((m): m is Meter & { deviceId: string } => !!m.deviceId);
          const [v, points] = await Promise.all([this.volume(meters, range), range ? this.consumption.byMeters(linked, range.from, range.to, '1 day') : []]);
          const k = new Map(linked.map((m) => [m.deviceId, m.multiplier ?? 1]));
          const days = new Map<string, number>();
          for (const p of points) {
            const day = new Date(Math.max(p.bucket.getTime(), range!.from.getTime())).toISOString();
            days.set(day, (days.get(day) ?? 0) + p.consumption * (k.get(p.deviceId) ?? 1));
          }
          return {
            utility,
            unit: meters[0].unit,
            consumption: v?.lastReading ? v.consumption : null,
            days: [...days].sort(([a], [b]) => a.localeCompare(b)).map(([time, value]) => ({ time, value: r3(value) })),
            swaps: (v?.per ?? []).flatMap((p) => p.replacements),
          };
        }),
      ),
    };
  }

  /** Total dos últimos 12 ciclos em que a pessoa morou na unidade. */
  async history(id: string, actor: PortalActor) {
    const s = await this.stay(id, actor);
    const now = new Date();
    const ref = s.row.endsAt && s.row.endsAt < now ? new Date(s.row.endsAt.getTime() - 1) : now;
    const cycles = Array.from({ length: 12 }, (_, back) => {
      const cycle = cycleAt(ref, APP_TIMEZONE, s.condo.billingDay ?? 1, back);
      return { back, cycle, range: clip(cycle, s.row, now) };
    }).filter((c) => c.range);
    const out: { utility: ResidentUtility; unit: string; cycles: { back: number; from: Date; to: Date; partial: boolean; consumption: number | null }[] }[] = [];
    for (const [utility, meters] of s.meters) {
      const totals = [];
      for (const c of cycles) {
        const v = await this.volume(meters, c.range);
        totals.push({ back: c.back, ...c.cycle, partial: c.range!.from > c.cycle.from || c.range!.to < c.cycle.to, consumption: v?.lastReading ? v.consumption : null });
      }
      out.push({ utility, unit: meters[0].unit, cycles: totals.reverse() });
    }
    return out;
  }

  async setGoal(id: string, utility: ResidentUtility, value: number | null, actor: PortalActor) {
    const s = await this.stay(id, actor);
    if (s.row.endsAt && s.row.endsAt <= new Date()) throw new NotFoundException('Você não mora mais nesta unidade');
    if (!s.meters.has(utility)) throw new NotFoundException('A unidade não tem este tipo de medição');
    // Meta nova pode avisar de novo no mesmo ciclo.
    await this.db.query(
      value === null
        ? `UPDATE unit_residents SET goals = goals - $2::text, goal_notices = goal_notices - $2::text WHERE id = $1`
        : `UPDATE unit_residents SET goals = goals || jsonb_build_object($2::text, $3::float8), goal_notices = goal_notices - $2::text WHERE id = $1`,
      value === null ? [id, utility] : [id, utility, value],
    );
    return { utility, value };
  }

  /** Contas fechadas da unidade, só dos ciclos que terminaram com a pessoa morando nela. */
  private bills(s: Stay, lineId: string | null = null): Promise<BillRow[]> {
    return this.db
      .query(
        `SELECT l.id, c.id AS "cycleId", c.utility, c.reference, c.period_from AS "from", c.period_to AS "to", c.due_date::text AS "dueDate",
                l.consumption::float8 AS consumption, coalesce(c.snapshot->>'measuredUnit', 'm³') AS unit, l.total::float8 AS total, l.amounts->'breakdown' AS breakdown,
                EXISTS (SELECT 1 FROM jsonb_array_elements(l.meters) x WHERE x->>'source' <> 'leitura') AS estimated
           FROM billing_lines l JOIN billing_cycles c ON c.id = l.cycle_id
          WHERE l.unit_id = $1 AND c.condominium_id = $2 AND c.status = 'fechado' AND NOT coalesce((l.unit->>'common')::boolean, false)
            AND ($3::uuid IS NULL OR l.id = $3) AND c.period_to > $4
          ORDER BY c.period_to DESC, c.utility LIMIT 60`,
        [s.unit.id, s.unit.condominiumId, lineId, s.row.startsAt],
      )
      .then((rows: BillRow[]) => rows.filter((r) => ownsCycle(r, s.row)));
  }

  async billList(id: string, actor: PortalActor) {
    return (await this.bills(await this.stay(id, actor))).map(({ cycleId: _c, ...b }) => b);
  }

  /** Filipeta em PDF. O gráfico dela não traz ciclos de quem morou antes. */
  async slip(id: string, lineId: string, actor: PortalActor) {
    const s = await this.stay(id, actor);
    const [bill] = await this.bills(s, lineId);
    if (!bill) throw new NotFoundException('Conta não encontrada');
    return this.billingDocs.slip(bill.cycleId, bill.id, undefined, s.row.startsAt);
  }

  /** Leituras feitas no visor (leiturista ou o próprio morador) enquanto a pessoa morava na unidade. */
  async readings(id: string, actor: PortalActor) {
    const s = await this.stay(id, actor);
    return this.db.query(
      `SELECT f.id, f.value, f.read_at AS "readAt", f.status, f.source, f.has_photo AS "hasPhoto", f.previous_value AS "previousValue", f.occurrence, m.code AS "meterCode", m.utility, m.unit
         FROM field_readings f JOIN meters m ON m.id = f.meter_id
        WHERE ${READING_SCOPE} ORDER BY f.read_at DESC LIMIT 60`,
      [s.unit.id, s.row.startsAt, s.row.endsAt],
    );
  }

  async photo(id: string, readingId: string, actor: PortalActor): Promise<{ contentType: string; bytes: Buffer }> {
    const s = await this.stay(id, actor);
    const [row] = await this.db.query(
      `SELECT p.content_type, p.bytes FROM field_photos p JOIN field_readings f ON f.id = p.reading_id JOIN meters m ON m.id = f.meter_id
        WHERE f.id = $4 AND ${READING_SCOPE}`,
      [s.unit.id, s.row.startsAt, s.row.endsAt, readingId],
    );
    if (!row) throw new NotFoundException('Leitura sem foto');
    return { contentType: row.content_type, bytes: row.bytes };
  }
}

/** Leituras da unidade no período do morador. Descartadas na conferência e o medidor geral ficam de fora. */
const READING_SCOPE = `f.unit_id = $1 AND f.read_at >= $2 AND f.read_at < coalesce($3::timestamptz, 'infinity')
  AND f.status <> 'rejected' AND coalesce((m.settings->>'mainMeter')::boolean, false) = false`;
