import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { Metrics, MeterUtility } from '../../common/enums.js';
import { APP_TIMEZONE } from '../../common/utils/timezone.js';
import {
  CompareBucket,
  ItemSlots,
  MAX_DAYS,
  MAX_PERIODS,
  PeriodSpec,
  ResolvedPeriod,
  chooseBucket,
  compareSummary,
  daysBetween,
  parsePeriod,
  resolvePeriod,
  round,
  slotKey,
} from './compare-math.js';
import { ConsumptionService } from './consumption.service.js';

const TZ = APP_TIMEZONE;

export interface CompareParams {
  kind: 'meter' | 'reservoir';
  periods: string[];
  ids?: string[];
  condominiumId?: string;
  utility?: MeterUtility;
  bucket?: CompareBucket;
}

interface Target {
  id: string;
  deviceId: string;
  name: string;
  code?: string;
  condominiumId: string | null;
  condominium: string | null;
  unitLabel: string | null;
  /** Medidores: fator para a unidade exibida. */
  k?: number;
  mainMeter?: boolean;
  /** Reservatórios. */
  capacityLiters?: number;
  heightCm?: number | null;
  sensorOffsetCm?: number;
}

/**
 * Compara o consumo de medidores ou de reservatórios entre dias (hora a hora) ou períodos (dia a dia).
 * Medidores: diferença do totalizador. Reservatórios: saída de água estimada pela descida do nível
 * (o enchimento pela bomba não conta), o mesmo cálculo da tela Análises.
 */
@Injectable()
export class CompareService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly consumption: ConsumptionService,
  ) {}

  async compare(p: CompareParams, actor?: { condominiumId?: string | null }, now = new Date()) {
    if (actor?.condominiumId) {
      if (p.condominiumId && p.condominiumId !== actor.condominiumId) throw new ForbiddenException('Acesso restrito ao seu condomínio');
      p = { ...p, condominiumId: actor.condominiumId };
    }
    const specs = p.periods.map((t) => parsePeriod(t));
    if (!specs.length || specs.some((s) => !s)) throw new BadRequestException('Informe os períodos como AAAA-MM-DD ou AAAA-MM-DD..AAAA-MM-DD');
    if (specs.length > MAX_PERIODS) throw new BadRequestException(`Compare no máximo ${MAX_PERIODS} períodos`);
    const list = specs as PeriodSpec[];
    if (list.some((s) => daysBetween(s.from, s.to) > MAX_DAYS)) throw new BadRequestException(`Cada período pode ter até ${MAX_DAYS} dias`);
    const bucket = chooseBucket(list, p.bucket);
    const periods = list.map((s) => resolvePeriod(s, bucket, TZ));

    const utility = p.utility ?? MeterUtility.WATER;
    // Usuário de um condomínio só enxerga o seu; os demais recebem a lista inteira para o filtro da tela.
    const scope = actor?.condominiumId ?? undefined;
    const all = p.kind === 'meter' ? await this.meterTargets(utility, scope) : await this.reservoirTargets(scope);
    const wanted = p.ids?.length ? new Set(p.ids) : null;
    // Sem escolha: o medidor geral fica fora da soma (senão a água das unidades conta duas vezes).
    const targets = all.filter((t) => (!p.condominiumId || t.condominiumId === p.condominiumId) && (wanted ? wanted.has(t.id) : !t.mainMeter));

    const items: ItemSlots[] = targets.map((t) => ({ id: t.id, values: periods.map((pr) => pr.slots.map(() => null)) }));
    const byDevice = new Map(targets.map((t, i) => [t.deviceId, { t, item: items[i] }]));
    for (const [i, pr] of periods.entries()) {
      if (pr.start >= now) continue;
      const to = pr.end < now ? pr.end : now;
      const points = p.kind === 'meter' ? await this.meterPoints(targets, utility, pr, to, bucket) : await this.reservoirPoints(targets, pr, to, bucket);
      const index = new Map(pr.slots.map((k, j) => [k, j]));
      for (const pt of points) {
        const e = byDevice.get(pt.deviceId);
        const j = index.get(slotKey(pt.bucket, bucket, TZ));
        if (!e || j === undefined) continue;
        e.item.values[i][j] = (e.item.values[i][j] ?? 0) + pt.value;
      }
    }

    const s = compareSummary(periods, items, bucket, now, TZ);
    const tById = new Map(targets.map((t) => [t.id, t]));
    return {
      kind: p.kind,
      utility: p.kind === 'meter' ? utility : null,
      unit: p.kind === 'meter' && utility === MeterUtility.ENERGY ? 'kWh' : 'm³',
      bucket,
      timezone: TZ,
      firstComplete: s.firstComplete,
      completedSlots: s.completedSlots,
      periods: s.periods,
      items: s.items
        .map((it) => {
          const t = tById.get(it.id)!;
          return { ...it, name: t.name, code: t.code ?? null, condominiumId: t.condominiumId, condominium: t.condominium, unitLabel: t.unitLabel, mainMeter: !!t.mainMeter };
        })
        .sort((a, b) => (b.totals[0] ?? -1) - (a.totals[0] ?? -1)),
      /** Medidores/reservatórios que podem ser escolhidos no filtro. */
      available: all.map((t) => ({ id: t.id, name: t.name, code: t.code ?? null, condominiumId: t.condominiumId, condominium: t.condominium, unitLabel: t.unitLabel, mainMeter: !!t.mainMeter })),
    };
  }

  /** Linhas do relatório em planilha: um item por linha, uma coluna por período. */
  csvRows(r: Awaited<ReturnType<CompareService['compare']>>) {
    const label = (pr: { from: string; to: string }) => (pr.from === pr.to ? pr.from : `${pr.from} a ${pr.to}`);
    const rows: Record<string, unknown>[] = r.items.map((it) => {
      const row: Record<string, unknown> = { condominio: it.condominium ?? '', unidade: it.unitLabel ?? '', nome: it.name, codigo: it.code ?? '' };
      r.periods.forEach((pr, i) => (row[label(pr)] = it.totals[i]));
      row.variacao_pct = it.variationPercent;
      row.unidade_medida = r.unit;
      return row;
    });
    const total: Record<string, unknown> = { condominio: 'TOTAL', unidade: '', nome: '', codigo: '' };
    r.periods.forEach((pr, i) => (total[label(pr)] = pr.total));
    total.variacao_pct = r.periods[1]?.variationPercent ?? null;
    total.unidade_medida = r.unit;
    return [...rows, total];
  }

  // ------------------------------------------------------------ alvos

  private async meterTargets(utility: MeterUtility, condominiumId?: string): Promise<Target[]> {
    const rows: Record<string, unknown>[] = await this.db.query(
      `SELECT m.id, m.device_id, m.code, m.name, m.unit, m.multiplier, m.settings, u.condominium_id, c.name AS condominium,
              CASE WHEN u.id IS NULL THEN NULL WHEN u.block = '' THEN u.number ELSE u.block || ' · ' || u.number END AS unit_label
         FROM meters m
         LEFT JOIN units u ON u.id = m.unit_id
         LEFT JOIN condominiums c ON c.id = u.condominium_id
        WHERE m.active AND m.device_id IS NOT NULL AND m.utility = $1 AND ($2::uuid IS NULL OR u.condominium_id = $2::uuid)
        ORDER BY c.name NULLS LAST, unit_label NULLS LAST, m.code`,
      [utility, condominiumId ?? null],
    );
    return rows.map((r) => ({
      id: r.id as string,
      deviceId: r.device_id as string,
      code: r.code as string,
      name: r.name as string,
      condominiumId: (r.condominium_id as string) ?? null,
      condominium: (r.condominium as string) ?? null,
      unitLabel: (r.unit_label as string) ?? null,
      k: Number(r.multiplier ?? 1) * (String(r.unit ?? '').toLowerCase() === 'l' ? 0.001 : 1),
      mainMeter: !!(r.settings as { mainMeter?: boolean } | null)?.mainMeter,
    }));
  }

  private async reservoirTargets(condominiumId?: string): Promise<Target[]> {
    const rows: Record<string, unknown>[] = await this.db.query(
      `SELECT r.id, r.device_id, r.name, r.capacity_liters, r.height_cm, r.settings, r.condominium_id, c.name AS condominium, r.group_name
         FROM reservoirs r LEFT JOIN condominiums c ON c.id = r.condominium_id
        WHERE r.active AND r.device_id IS NOT NULL AND ($1::uuid IS NULL OR r.condominium_id = $1::uuid)
        ORDER BY c.name NULLS LAST, r.name`,
      [condominiumId ?? null],
    );
    return rows.map((r) => ({
      id: r.id as string,
      deviceId: r.device_id as string,
      name: r.name as string,
      condominiumId: (r.condominium_id as string) ?? null,
      condominium: (r.condominium as string) ?? (r.group_name as string) ?? null,
      unitLabel: null,
      capacityLiters: Number(r.capacity_liters),
      heightCm: r.height_cm !== null && r.height_cm !== undefined ? Number(r.height_cm) : null,
      sensorOffsetCm: Number((r.settings as { sensorOffsetCm?: number } | null)?.sensorOffsetCm ?? 0),
    }));
  }

  // ------------------------------------------------------------ leituras

  private async meterPoints(targets: Target[], utility: MeterUtility, p: ResolvedPeriod, to: Date, bucket: CompareBucket) {
    const metric = utility === MeterUtility.ENERGY ? Metrics.ENERGY : Metrics.VOLUME;
    const k = new Map(targets.map((t) => [t.deviceId, t.k ?? 1]));
    const pts = await this.consumption.byBucket(
      targets.map((t) => t.deviceId),
      p.start,
      to,
      bucket === 'hour' ? '1 hour' : '1 day',
      metric,
    );
    return pts.map((x) => ({ deviceId: x.deviceId, bucket: x.bucket, value: x.consumption * (k.get(x.deviceId) ?? 1) }));
  }

  /** Saída de água (m³) por intervalo: soma das quedas do nível médio a cada 15 min. */
  private async reservoirPoints(targets: Target[], p: ResolvedPeriod, to: Date, bucket: CompareBucket) {
    if (!targets.length) return [];
    const ids = targets.map((t) => t.deviceId);
    const pct = await this.levelDrops(ids, Metrics.LEVEL_PERCENT, p.start, to, bucket);
    const withPct = new Set(pct.map((r) => r.deviceId));
    const cmIds = targets.filter((t) => !withPct.has(t.deviceId) && t.heightCm).map((t) => t.deviceId);
    const cm = cmIds.length ? await this.levelDrops(cmIds, Metrics.LEVEL_CM, p.start, to, bucket) : [];
    const byDevice = new Map(targets.map((t) => [t.deviceId, t]));
    const out: { deviceId: string; bucket: Date; value: number }[] = [];
    for (const r of pct) {
      const t = byDevice.get(r.deviceId)!;
      out.push({ deviceId: r.deviceId, bucket: r.bucket, value: round(((r.drop / 100) * (t.capacityLiters ?? 0)) / 1000, 4) });
    }
    for (const r of cm) {
      const t = byDevice.get(r.deviceId)!;
      out.push({ deviceId: r.deviceId, bucket: r.bucket, value: round(((r.drop / (t.heightCm ?? 1)) * (t.capacityLiters ?? 0)) / 1000, 4) });
    }
    return out;
  }

  private async levelDrops(deviceIds: string[], metric: string, from: Date, to: Date, bucket: CompareBucket) {
    const rows: { device_id: string; bucket: Date; drop: number }[] = await this.db.query(
      `WITH b AS (
         SELECT device_id, time_bucket('15 minutes'::interval, time) AS t, avg(value) AS v
           FROM readings
          WHERE device_id IN (SELECT id FROM devices) AND metric = $1 AND device_id = ANY($2::uuid[])
            AND time >= $3::timestamptz - interval '15 minutes' AND time < $4
          GROUP BY 1, 2
       ), d AS (
         SELECT device_id, t, v - lag(v) OVER w AS dv, t - lag(t) OVER w AS gap
           FROM b WINDOW w AS (PARTITION BY device_id ORDER BY t)
       )
       SELECT device_id, time_bucket($5::interval, t, $6) AS bucket,
              coalesce(-sum(dv) FILTER (WHERE dv < 0 AND gap <= interval '1 hour'), 0)::float AS drop
         FROM d
        WHERE t >= $3::timestamptz AND dv IS NOT NULL
        GROUP BY 1, 2`,
      [metric, deviceIds, from, to, bucket === 'hour' ? '1 hour' : '1 day', TZ],
    );
    return rows.map((r) => ({ deviceId: r.device_id, bucket: new Date(r.bucket), drop: Number(r.drop) }));
  }
}
