import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { TenantsService } from '../tenants/tenants.service.js';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, IsNull, Repository } from 'typeorm';
import { AccessActor, assertCondoAccess, assertUnitAccess, scopeCondos } from '../auth/access.js';
import { MeterUtility } from '../../common/enums.js';
import { APP_TIMEZONE } from '../../common/utils/timezone.js';
import { cycleStart } from '../../common/utils/zoned.js';
import { Meter } from '../meters/entities/meter.entity.js';
import { loadReplacements, loadSegments, ReplacementView, segmentAt, SeriesSegment, seriesSql, totalizerMetric } from '../meters/meter-series.js';
import { ConsumptionService } from '../reports/consumption.service.js';
import { Reservoir } from '../reservoirs/entities/reservoir.entity.js';
import {
  CreateCondominiumDto,
  CreateContactDto,
  CreateUnitDto,
  UpdateCondominiumDto,
  UpdateContactDto,
  UpdateUnitDto,
} from './dto/condominium.dto.js';
import { CondoContact } from './entities/condo-contact.entity.js';
import { Condominium } from './entities/condominium.entity.js';
import { Unit, unitLabel } from './entities/unit.entity.js';
import { consumptionTotals, PeriodConsumption, periodConsumption, ReadingPoint, shares, SwapSummary } from './period-consumption.js';
import { splitUnit } from './unit-label.js';

export { splitUnit };

/** Usuário da requisição; o alcance dele (empresa, condomínios ou unidade) está em auth/access.ts. */
export type Actor = AccessActor;

@Injectable()
export class CondominiumsService {
  constructor(
    @InjectRepository(Condominium) private readonly condos: Repository<Condominium>,
    @InjectRepository(CondoContact) private readonly contacts: Repository<CondoContact>,
    @InjectRepository(Unit) private readonly units: Repository<Unit>,
    @InjectRepository(Meter) private readonly meters: Repository<Meter>,
    @InjectRepository(Reservoir) private readonly reservoirs: Repository<Reservoir>,
    @InjectDataSource() private readonly db: DataSource,
    private readonly tenants: TenantsService,
    private readonly consumption: ConsumptionService,
  ) {}

  assertAccess(actor: Actor | undefined, condominiumId: string) {
    assertCondoAccess(actor, condominiumId);
  }

  // ------------------------------------------------------------ condomínios
  async list(actor?: Actor) {
    const allowed = scopeCondos(actor);
    const where = allowed ? { id: In(allowed) } : {};
    const list = await this.condos.find({ where, order: { name: 'ASC' } });
    if (!list.length) return [];
    const ids = list.map((c) => c.id);
    const [unitCounts, meterCounts, alertCounts, reservoirCounts] = await Promise.all([
      this.db.query(`SELECT condominium_id, count(*)::int AS n FROM units WHERE condominium_id = ANY($1::uuid[]) GROUP BY 1`, [ids]),
      this.db.query(
        `SELECT u.condominium_id, count(m.id)::int AS n FROM meters m JOIN units u ON u.id = m.unit_id
          WHERE u.condominium_id = ANY($1::uuid[]) GROUP BY 1`,
        [ids],
      ),
      this.db.query(
        `SELECT coalesce(u.condominium_id, r.condominium_id, a.condominium_id) AS condominium_id, count(*)::int AS n
           FROM alerts a
           LEFT JOIN meters m ON m.device_id = a.device_id
           LEFT JOIN units u ON u.id = m.unit_id
           LEFT JOIN reservoirs r ON r.device_id = a.device_id
          WHERE a.status <> 'resolved' AND coalesce(u.condominium_id, r.condominium_id, a.condominium_id) = ANY($1::uuid[])
          GROUP BY 1`,
        [ids],
      ),
      this.db.query(`SELECT condominium_id, count(*)::int AS n FROM reservoirs WHERE condominium_id = ANY($1::uuid[]) GROUP BY 1`, [ids]),
    ]);
    const idx = (rows: { condominium_id: string; n: number }[]) => new Map(rows.map((r) => [r.condominium_id, r.n]));
    const [u, m, a, r] = [idx(unitCounts), idx(meterCounts), idx(alertCounts), idx(reservoirCounts)];
    return list.map((c) => ({ ...c, unitCount: u.get(c.id) ?? 0, meterCount: m.get(c.id) ?? 0, reservoirCount: r.get(c.id) ?? 0, openAlerts: a.get(c.id) ?? 0 }));
  }

  async get(id: string, actor?: Actor) {
    this.assertAccess(actor, id);
    const c = await this.condos.findOne({ where: { id } });
    if (!c) throw new NotFoundException('Condomínio não encontrado');
    return c;
  }

  async create(dto: CreateCondominiumDto) {
    await this.tenants.assertLimit('maxCondominiums');
    return this.condos.save(this.condos.create({ ...dto, groupName: dto.groupName ?? dto.name }));
  }

  async update(id: string, dto: UpdateCondominiumDto) {
    return this.condos.save(Object.assign(await this.get(id), dto));
  }

  async remove(id: string) {
    await this.db.transaction(async (m) => {
      const unitIds = (await m.find(Unit, { where: { condominiumId: id } })).map((u) => u.id);
      if (unitIds.length) await m.update(Meter, { unitId: In(unitIds) }, { unitId: null });
      await m.update(Reservoir, { condominiumId: id }, { condominiumId: null });
      await m.delete(Unit, { condominiumId: id });
      await m.delete(CondoContact, { condominiumId: id });
      await m.delete(Condominium, { id });
    });
  }

  // ------------------------------------------------------------ responsáveis
  async listContacts(condominiumId: string, actor?: Actor) {
    await this.get(condominiumId, actor);
    return this.contacts.find({ where: { condominiumId }, order: { role: 'ASC', name: 'ASC' } });
  }

  async addContact(condominiumId: string, dto: CreateContactDto) {
    await this.get(condominiumId);
    return this.contacts.save(this.contacts.create({ ...dto, email: dto.email || null, condominiumId }));
  }

  async updateContact(condominiumId: string, id: string, dto: UpdateContactDto) {
    const c = await this.contacts.findOne({ where: { id, condominiumId } });
    if (!c) throw new NotFoundException('Contato não encontrado');
    return this.contacts.save(Object.assign(c, dto, dto.email === '' ? { email: null } : {}));
  }

  async removeContact(condominiumId: string, id: string) {
    await this.contacts.delete({ id, condominiumId });
  }

  /** Dispositivos do condomínio (medidores das unidades e reservatórios). */
  async deviceIds(condominiumId: string): Promise<string[]> {
    return this.deviceIdsOf([condominiumId]);
  }

  async deviceIdsOf(condominiumIds: string[]): Promise<string[]> {
    const rows: { device_id: string }[] = await this.db.query(
      `SELECT m.device_id FROM meters m JOIN units u ON u.id = m.unit_id WHERE u.condominium_id = ANY($1::uuid[])
       UNION SELECT r.device_id FROM reservoirs r WHERE r.condominium_id = ANY($1::uuid[])`,
      [condominiumIds],
    );
    return rows.map((r) => r.device_id).filter(Boolean);
  }

  /** Alertas dos dispositivos do condomínio, com a unidade de cada um. */
  async alerts(condominiumId: string, actor: Actor | undefined, status?: string) {
    await this.get(condominiumId, actor);
    const ids = await this.deviceIds(condominiumId);
    return this.db.query(
      `SELECT a.id, a.severity, a.status, a.message, a.value, a.source, a.code,
              a.triggered_at AS "triggeredAt", a.acknowledged_at AS "acknowledgedAt", a.resolved_at AS "resolvedAt",
              a.device_id AS "deviceId", coalesce(r.name, d.name, 'Condomínio inteiro') AS "deviceName",
              r.id AS "reservoirId",
              u.id AS "unitId", CASE WHEN u.block = '' THEN u.number ELSE u.block || ' · ' || u.number END AS "unitLabel"
         FROM alerts a
         LEFT JOIN devices d ON d.id = a.device_id
         LEFT JOIN reservoirs r ON r.device_id = a.device_id
         -- Alerta de um aparelho já trocado continua no histórico da unidade onde ele estava.
         LEFT JOIN meters m ON m.id = coalesce(
           (SELECT s.meter_id FROM meter_replacements s WHERE s.old_device_id = a.device_id AND s.replaced_at >= a.triggered_at
             ORDER BY s.replaced_at LIMIT 1),
           (SELECT x.id FROM meters x WHERE x.device_id = a.device_id))
         LEFT JOIN units u ON u.id = m.unit_id
        WHERE (u.condominium_id = $3 OR a.condominium_id = $3 OR (u.id IS NULL AND a.device_id = ANY($1::uuid[]))) AND ($2::text IS NULL OR a.status = $2)
        ORDER BY a.triggered_at DESC LIMIT 300`,
      [ids, status ?? null, condominiumId],
    );
  }

  // ------------------------------------------------------------ unidades
  async listUnits(condominiumId: string, actor?: Actor) {
    await this.get(condominiumId, actor);
    const units = await this.units.find({ where: { condominiumId } });
    const meters = units.length ? await this.meters.find({ where: { unitId: In(units.map((u) => u.id)) } }) : [];
    return units
      .map((u) => ({ ...u, label: unitLabel(u), meters: meters.filter((m) => m.unitId === u.id) }))
      .sort((a, b) => a.block.localeCompare(b.block, 'pt-BR', { numeric: true }) || a.number.localeCompare(b.number, 'pt-BR', { numeric: true }));
  }

  async getUnit(id: string, actor?: Actor) {
    const u = await this.units.findOne({ where: { id } });
    if (!u) throw new NotFoundException('Unidade não encontrada');
    assertUnitAccess(actor, u);
    const meters = await this.meters.find({ where: { unitId: id } });
    const condominium = await this.condos.findOne({ where: { id: u.condominiumId } });
    return { ...u, label: unitLabel(u), meters, condominium };
  }

  async createUnit(condominiumId: string, dto: CreateUnitDto) {
    await this.get(condominiumId);
    const { meterIds, ...rest } = dto;
    const exists = await this.units.findOne({ where: { condominiumId, block: rest.block ?? '', number: rest.number } });
    if (exists) throw new BadRequestException('Já existe uma unidade com esse bloco e número');
    const unit = await this.units.save(this.units.create({ ...rest, block: rest.block ?? '', email: rest.email || null, condominiumId }));
    if (meterIds) await this.setMeters(unit.id, meterIds);
    return this.getUnit(unit.id);
  }

  async updateUnit(id: string, dto: UpdateUnitDto) {
    const unit = await this.units.findOne({ where: { id } });
    if (!unit) throw new NotFoundException('Unidade não encontrada');
    const { meterIds, ...rest } = dto;
    Object.assign(unit, rest);
    if (rest.email === '') unit.email = null;
    await this.units.save(unit);
    if (meterIds) await this.setMeters(id, meterIds);
    return this.getUnit(id);
  }

  async removeUnit(id: string) {
    await this.meters.update({ unitId: id }, { unitId: null });
    await this.units.delete(id);
  }

  private async setMeters(unitId: string, meterIds: string[]) {
    await this.meters.update({ unitId }, { unitId: null });
    if (meterIds.length) await this.meters.update({ id: In(meterIds) }, { unitId });
  }

  /**
   * Cria condomínios e unidades a partir do cadastro dos medidores (grupo + unidade consumidora),
   * útil depois de importar o inventário da GroupLink, e vincula os reservatórios sem condomínio
   * cujo grupo é o grupo de um condomínio. Não altera o que já existe.
   */
  async importFromMeters() {
    const meters = await this.meters.find({ where: { unitId: IsNull() } });
    let condosCreated = 0;
    let unitsCreated = 0;
    let linked = 0;
    for (const m of meters) {
      if (!m.groupName) continue;
      let condo = await this.condos.findOne({ where: { groupName: m.groupName } });
      if (!condo) {
        condo = await this.condos.save(this.condos.create({ name: m.groupName, groupName: m.groupName }));
        condosCreated++;
      }
      if (!m.consumerUnit) continue;
      const { block, number } = splitUnit(m.consumerUnit);
      let unit = await this.units.findOne({ where: { condominiumId: condo.id, block, number } });
      if (!unit) {
        unit = await this.units.save(this.units.create({ condominiumId: condo.id, block, number }));
        unitsCreated++;
      }
      await this.meters.update(m.id, { unitId: unit.id });
      linked++;
    }
    const [res] = await this.db.query(
      `WITH linked AS (
         UPDATE reservoirs r SET condominium_id = c.id FROM condominiums c
          WHERE r.condominium_id IS NULL AND r.group_name IS NOT NULL AND r.group_name = c.group_name
          RETURNING r.id)
       SELECT count(*)::int AS n FROM linked`,
    );
    return { condosCreated, unitsCreated, metersLinked: linked, reservoirsLinked: Number(res?.n ?? 0) };
  }

  // ------------------------------------------------------------ consumo por período
  /** Período padrão: do início do ciclo de leitura do condomínio até agora. */
  defaultPeriod(condo: Condominium, from?: Date, to?: Date) {
    const end = to ?? new Date();
    return { from: from ?? cycleStart(end, APP_TIMEZONE, condo.billingDay ?? 1), to: end };
  }

  /** Leitura do totalizador em `at`: a última até `at` ou, se não houver, a primeira depois (até `limit`). */
  private async seriesAt(segments: SeriesSegment[], metric: string, at: Date, limit: Date, edge: 'start' | 'end') {
    const out = new Map<string, SeriesPoint>();
    const load = async (list: SeriesSegment[], time: (col: string) => string, order: 'ASC' | 'DESC', args: Date[]) => {
      const rows: { device_id: string; time: Date; value: number; dial: number }[] = await this.db.query(
        `SELECT DISTINCT ON (device_id) device_id, time, value, dial FROM ${seriesSql({ segments: '$2', metric: '$1', time })} r
          ORDER BY device_id, time ${order}`,
        [metric, JSON.stringify(list), ...args],
      );
      rows.forEach((r) => out.set(r.device_id, { time: new Date(r.time), value: Number(r.value), dial: Number(r.dial) }));
    };
    await load(segments, (c) => `${c} <= $3 AND ${c} > $3::timestamptz - interval '60 days'`, 'DESC', [at]);
    if (edge === 'start') {
      const missing = segments.filter((x) => !out.has(x.device));
      if (missing.length) await load(missing, (c) => `${c} > $3 AND ${c} <= $4`, 'ASC', [at, limit]);
    }
    return out;
  }

  /**
   * Leitura inicial, final e consumo de cada medidor no período. Com troca de medidor no meio, a
   * leitura inicial é a do visor antigo, a final a do novo, e o consumo soma os dois trechos.
   */
  async meterPeriod(meters: Meter[], from: Date, to: Date) {
    const byMetric = new Map<string, Meter[]>();
    for (const m of meters.filter((x) => x.deviceId)) {
      const metric = totalizerMetric(m.utility);
      byMetric.set(metric, [...(byMetric.get(metric) ?? []), m]);
    }
    const result = new Map<string, MeterPeriod>();
    const swaps = await loadReplacements(this.db, meters.map((m) => m.id));
    for (const [metric, list] of byMetric) {
      const ids = list.map((m) => m.deviceId!);
      const segments = await loadSegments(this.db, ids, metric);
      const [start, end] = await Promise.all([this.seriesAt(segments, metric, from, to, 'start'), this.seriesAt(segments, metric, to, to, 'end')]);
      for (const m of list) {
        const [first, last] = [start.get(m.deviceId!) ?? null, end.get(m.deviceId!) ?? null];
        const raw = periodConsumption(first, last, from, 1);
        const k = m.multiplier ?? 1;
        result.set(m.id, {
          ...raw,
          initial: first && { time: first.time, value: r3(first.dial)! },
          final: last && { time: last.time, value: r3(last.dial)! },
          consumption: raw.consumption === null ? null : Math.round(raw.consumption * k * 1000) / 1000,
          replacements: swaps.filter((s) => s.meterId === m.id && s.replacedAt > from && s.replacedAt <= to).map(swapSummary),
        });
      }
    }
    return result;
  }

  /** Consumo de uma unidade no período, com série diária por medidor. */
  async unitConsumption(unitId: string, actor: Actor | undefined, from?: Date, to?: Date) {
    const unit = await this.getUnit(unitId, actor);
    const period = this.defaultPeriod(unit.condominium!, from, to);
    const per = await this.meterPeriod(unit.meters, period.from, period.to);
    const spanDays = (period.to.getTime() - period.from.getTime()) / 86400_000;
    const bucket = spanDays <= 2 ? '1 hour' : spanDays <= 120 ? '1 day' : '1 week';
    const points = await this.consumption.byMeters(unit.meters.filter((m): m is Meter & { deviceId: string } => !!m.deviceId), period.from, period.to, bucket);
    return {
      unit: { id: unit.id, label: unit.label, block: unit.block, number: unit.number, externalCode: unit.externalCode, responsibleName: unit.responsibleName },
      condominium: { id: unit.condominiumId, name: unit.condominium?.name },
      period: { ...period, bucket },
      meters: unit.meters.map((m) => ({
        meterId: m.id,
        code: m.code,
        name: m.name,
        utility: m.utility,
        unit: m.unit,
        ...per.get(m.id),
        series: points
          .filter((p) => p.deviceId === m.deviceId)
          .map((p) => ({ time: p.bucket, consumption: Math.round(p.consumption * (m.multiplier ?? 1) * 1000) / 1000 })),
      })),
    };
  }

  /** Relatório do condomínio: uma linha por medidor de cada unidade (base para o rateio). */
  /**
   * Troca o tipo (água, gás, energia) de todos os medidores das unidades do condomínio e deixa
   * esse tipo fixo: medidores que entrarem depois (planilha, "Adicionar dispositivos") já ficam
   * assim. 'mixed' tira a trava e mantém o tipo atual de cada medidor.
   */
  async setMetersUtility(condominiumId: string, actor: Actor | undefined, utility: 'water' | 'gas' | 'energy' | 'mixed') {
    const condo = await this.get(condominiumId, actor);
    const fixed = utility === 'mixed' ? null : (utility as MeterUtility);
    await this.condos.update(condo.id, { meterUtility: fixed });
    if (!fixed) return { updated: 0, fixed: null };
    const units = await this.listUnits(condominiumId, actor);
    const ids = units.flatMap((u) => u.meters.map((m) => m.id));
    if (ids.length) await this.meters.update({ id: In(ids) }, { utility: fixed, unit: fixed === MeterUtility.ENERGY ? 'kWh' : 'm3' });
    return { updated: ids.length, fixed };
  }

  /**
   * Grava leituras informadas à mão (ex.: leitura inicial do ciclo antes da integração existir).
   * Substitui uma leitura que já exista no mesmo instante. Só para administradores da empresa.
   */
  async setManualReadings(condominiumId: string, actor: (Actor & { name?: string }) | undefined, items: { meterId: string; time: Date; value: number }[]) {
    await this.get(condominiumId, actor);
    const units = await this.listUnits(condominiumId);
    const meters = new Map(units.flatMap((u) => u.meters.map((m) => [m.id, { meter: m, unit: u }] as const)));
    const errors: string[] = [];
    // Leitura anterior a uma troca vai para o aparelho que estava instalado naquele momento.
    const wanted = items.map((it) => meters.get(it.meterId)?.meter).filter((m): m is Meter & { deviceId: string } => !!m?.deviceId);
    const segments: SeriesSegment[] = [];
    for (const metric of new Set(wanted.map((m) => totalizerMetric(m.utility)))) {
      segments.push(...(await loadSegments(this.db, wanted.filter((m) => totalizerMetric(m.utility) === metric).map((m) => m.deviceId), metric)));
    }
    const rows: { time: Date; deviceId: string; metric: string; value: number; unit: string; raw: string }[] = [];
    for (const it of items) {
      const found = meters.get(it.meterId);
      if (!found) {
        errors.push(`Medidor ${it.meterId} não pertence a este condomínio`);
        continue;
      }
      const { meter, unit } = found;
      if (!meter.deviceId) {
        errors.push(`${unit.label}: o medidor ${meter.code} não está ligado a um dispositivo`);
        continue;
      }
      const segment = segmentAt(segments, meter.deviceId, it.time);
      if (!segment?.source) {
        errors.push(`${unit.label}: o medidor ${meter.code} não tinha dispositivo nesse horário (veja a troca de medidor)`);
        continue;
      }
      const k = segment.k || 1;
      rows.push({
        time: it.time,
        deviceId: segment.source,
        metric: totalizerMetric(meter.utility),
        value: it.value / k,
        unit: meter.unit,
        raw: JSON.stringify({ source: 'manual', by: actor?.name ?? null, at: new Date().toISOString(), displayed: it.value }),
      });
    }
    for (let i = 0; i < rows.length; i += 500) {
      const chunk = rows.slice(i, i + 500);
      const params: unknown[] = [];
      const values = chunk.map((r, j) => {
        params.push(r.time, r.deviceId, r.metric, r.value, r.unit, r.raw);
        const b = j * 6;
        return `($${b + 1}, $${b + 2}, $${b + 3}, $${b + 4}, $${b + 5}, $${b + 6}::jsonb)`;
      });
      await this.db.query(
        `INSERT INTO readings (time, device_id, metric, value, unit, raw) VALUES ${values.join(', ')}
         ON CONFLICT (time, device_id, metric) DO UPDATE SET value = EXCLUDED.value, unit = EXCLUDED.unit, raw = EXCLUDED.raw, received_at = now()`,
        params,
      );
    }
    return { received: items.length, saved: rows.length, errors };
  }

  async condoConsumption(condominiumId: string, actor: Actor | undefined, from?: Date, to?: Date) {
    const condo = await this.get(condominiumId, actor);
    const period = this.defaultPeriod(condo, from, to);
    const units = await this.listUnits(condominiumId);
    const meters = units.flatMap((u) => u.meters.map((m) => ({ unit: u, meter: m })));
    const per = await this.meterPeriod(meters.map((x) => x.meter), period.from, period.to);
    const rows = meters.map(({ unit, meter }) => {
      const p = per.get(meter.id);
      return {
        unitId: unit.id,
        meterId: meter.id,
        bloco: unit.block,
        unidade: unit.number,
        codigo_unidade: unit.externalCode,
        responsavel: unit.responsibleName,
        medidor: meter.code,
        tipo: meter.utility,
        leitura_inicial: r3(p?.initial?.value),
        data_leitura_inicial: p?.initial?.time ?? null,
        leitura_final: r3(p?.final?.value),
        data_leitura_final: p?.final?.time ?? null,
        consumo: p?.consumption ?? null,
        unidade_medida: meter.unit,
        situacao: p?.status ?? 'sem_leituras',
        participacao_pct: null as number | null,
        medidor_geral: !!meter.settings?.mainMeter,
        trocas: p?.replacements ?? [],
      };
    });
    for (const t of new Set(rows.map((r) => r.tipo))) {
      const group = rows.filter((r) => r.tipo === t && !r.medidor_geral);
      shares(group.map((r) => r.consumo)).forEach((v, i) => (group[i].participacao_pct = v));
    }
    const { totals, mainTotals } = consumptionTotals(rows);
    return { condominium: { id: condo.id, name: condo.name, externalCode: condo.externalCode }, period, totals, mainTotals, rows };
  }
}

/** Ponto da série: `value` é o totalizador contínuo, `dial` o que o visor mostrava. */
interface SeriesPoint extends ReadingPoint {
  dial: number;
}

export interface MeterPeriod extends PeriodConsumption {
  replacements: SwapSummary[];
}

const swapSummary = (s: ReplacementView): SwapSummary => ({
  data: s.replacedAt,
  medidor_retirado: s.oldCode,
  leitura_retirada: r3(s.oldFinalReading),
  medidor_instalado: s.newCode,
  leitura_instalacao: r3(s.newInitialReading)!,
});

/** Leituras com 3 casas (litros), como no visor do hidrômetro. */
function r3(v: number | null | undefined) {
  return v === null || v === undefined ? null : Math.round(v * 1000) / 1000;
}
