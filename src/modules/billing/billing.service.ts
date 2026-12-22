import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, IsNull, Not, Repository } from 'typeorm';
import { Events } from '../../common/events.js';
import { APP_TIMEZONE } from '../../common/utils/timezone.js';
import { cycleStart, localDate, zonedMidnight } from '../../common/utils/zoned.js';
import { Actor as CondoActor, CondominiumsService } from '../condominiums/condominiums.service.js';
import type { SwapSummary } from '../condominiums/period-consumption.js';
import type { Meter } from '../meters/entities/meter.entity.js';
import { calculate, type EstimateBase, meterCycle, MeterOverride, PENDING_SITUATIONS, TariffDefinition, validateTariff } from './billing-math.js';
import type { CreateCycleDto, OverrideDto, AdjustmentDto, SaveConfigDto, SaveTariffDto, SaveUnitSettingsDto, TemplateDto, UpdateCycleDto } from './dto/billing.dto.js';
import {
  BILLING_UTILITIES, BillingConfig, BillingCycle, BillingLine, BillingSettings, BillingTariff, BillingTemplate, BillingTemplateSettings, BillingUnitSettings,
  BillingUtility, CycleEvent, DEFAULT_BILLING_SETTINGS, DEFAULT_TEMPLATE, LineMeter, TariffVersion,
} from './entities/billing.entities.js';

export type Actor = CondoActor & { name?: string };

const DAY = 86_400_000;
const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => {
  const { y, m, d: day } = localDate(d, APP_TIMEZONE);
  return `${y}-${pad(m)}-${pad(day)}`;
};
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dateBr = (d: Date) => d.toLocaleDateString('pt-BR', { timeZone: APP_TIMEZONE });
const defined = <T extends object>(o: T | null | undefined) => Object.fromEntries(Object.entries(o ?? {}).filter(([, v]) => v !== undefined)) as Partial<T>;

/** Versão da tarifa em vigor no último dia do ciclo. */
export function tariffVersionAt(versions: TariffVersion[], day: string): TariffVersion | null {
  return [...versions].filter((v) => v.validFrom <= day).sort((a, b) => b.validFrom.localeCompare(a.validFrom))[0] ?? null;
}

/** O que merece uma segunda olhada, sem travar o fechamento. */
export function lineWarnings(l: Pick<BillingLine, 'meters' | 'total' | 'unit'>, from: Date, toleranceDays: number): string[] {
  const out: string[] = [];
  for (const m of l.meters) {
    const code = l.meters.length > 1 ? `${m.code}: ` : '';
    if (m.source !== 'leitura') continue;
    if (m.situation === 'parcial') out.push(`${code}a primeira leitura é posterior ao início do ciclo`);
    if (m.situation === 'compensando') out.push(`${code}leitura abaixo do que já foi cobrado pela média; nada a cobrar neste ciclo`);
    if (m.carried && m.situation === 'ok') out.push(`${code}a leitura inicial é a do fechamento anterior`);
    if (!m.carried && m.initialAt && from.getTime() - Date.parse(m.initialAt) > Math.max(toleranceDays, 1) * DAY) out.push(`${code}a leitura inicial é de ${dateBr(new Date(m.initialAt))}, antes do ciclo`);
    if (m.consumption === 0 && m.situation === 'ok') out.push(`${code}consumo zero`);
    if (m.consumption !== null && m.expected !== null && m.expected > 0 && m.consumption > m.expected * 3 && m.consumption - m.expected > 1) out.push(`${code}consumo muito acima da média (${r3(m.expected).toLocaleString('pt-BR')})`);
  }
  return out;
}

@Injectable()
export class BillingService {
  /** Uma alteração por vez em cada ciclo, para um recálculo não apagar o que outro gravou. */
  private readonly locks = new Map<string, Promise<unknown>>();

  constructor(
    @InjectRepository(BillingTariff) private readonly tariffs: Repository<BillingTariff>,
    @InjectRepository(BillingConfig) private readonly configs: Repository<BillingConfig>,
    @InjectRepository(BillingUnitSettings) private readonly unitSettings: Repository<BillingUnitSettings>,
    @InjectRepository(BillingTemplate) private readonly templates: Repository<BillingTemplate>,
    @InjectRepository(BillingCycle) private readonly cycles: Repository<BillingCycle>,
    @InjectRepository(BillingLine) private readonly lines: Repository<BillingLine>,
    @InjectDataSource() private readonly db: DataSource,
    private readonly condos: CondominiumsService,
    private readonly events: EventEmitter2,
  ) {}

  private async locked<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(key) ?? Promise.resolve();
    const run = prev.catch(() => undefined).then(fn);
    const tail = run.catch(() => undefined);
    this.locks.set(key, tail);
    try {
      return await run;
    } finally {
      if (this.locks.get(key) === tail) this.locks.delete(key);
    }
  }

  // ------------------------------------------------------------ tarifas
  /** Tarifas da empresa e, com condomínio, também as só dele. */
  async listTariffs(condominiumId?: string) {
    const where = condominiumId ? [{ condominiumId: IsNull() }, { condominiumId }] : { condominiumId: IsNull() };
    return this.tariffs.find({ where, order: { name: 'ASC' } });
  }

  async saveTariff(id: string | null, dto: SaveTariffDto) {
    const versions = [...dto.versions].sort((a, b) => a.validFrom.localeCompare(b.validFrom));
    if (new Set(versions.map((v) => v.validFrom)).size !== versions.length) throw new BadRequestException('Há duas tabelas com a mesma data de início');
    for (const v of versions) {
      const errors = validateTariff(v.definition as TariffDefinition);
      if (errors.length) throw new BadRequestException(`Tabela de ${v.validFrom.split('-').reverse().join('/')}: ${errors.join('; ')}`);
    }
    if (dto.condominiumId) await this.condos.get(dto.condominiumId);
    const data = { name: dto.name.trim(), versions: versions as TariffVersion[] };
    if (!id) return this.tariffs.save(this.tariffs.create({ ...data, utility: dto.utility, kind: dto.kind, condominiumId: dto.condominiumId ?? null }));
    const t = await this.tariffs.findOne({ where: { id } });
    if (!t) throw new NotFoundException('Tarifa não encontrada');
    const saved = await this.tariffs.save(Object.assign(t, data));
    for (const c of await this.configs.find({ where: { tariffId: id } })) await this.recalculateOpen(c.condominiumId, c.utility);
    return saved;
  }

  async removeTariff(id: string) {
    if (await this.configs.count({ where: { tariffId: id } })) throw new ConflictException('Esta tarifa está em uso por um condomínio. Troque a tarifa dele antes de excluir.');
    await this.tariffs.delete(id);
  }

  // ------------------------------------------------------------ regras do condomínio
  private resolveSettings(utility: BillingUtility, saved?: Partial<BillingSettings> | null): BillingSettings {
    const s = { ...DEFAULT_BILLING_SETTINGS, ...defined(saved) } as BillingSettings;
    if (!s.chargedUnit) s.chargedUnit = utility === 'energy' ? 'kWh' : 'm³';
    return s;
  }

  async setup(condominiumId: string) {
    const condo = await this.condos.get(condominiumId);
    const [units, configs, tariffs, settings] = await Promise.all([
      this.condos.listUnits(condominiumId),
      this.configs.find({ where: { condominiumId } }),
      this.listTariffs(condominiumId),
      this.unitSettings.find(),
    ]);
    const byUnit = new Map(settings.map((s) => [s.unitId, s]));
    const present = new Set(units.flatMap((u) => u.meters.map((m) => m.utility as string)));
    return {
      utilities: BILLING_UTILITIES.map((utility) => {
        const c = configs.find((x) => x.utility === utility);
        return { utility, hasMeters: present.has(utility), configured: !!c, tariffId: c?.tariffId ?? null, settings: this.resolveSettings(utility, c?.settings) };
      }),
      tariffs,
      units: units.map((u) => ({ unitId: u.id, label: u.label, hasMeter: u.meters.length > 0, commonArea: byUnit.get(u.id)?.commonArea ?? false, idealFraction: byUnit.get(u.id)?.idealFraction ?? null })),
      next: Object.fromEntries(await Promise.all(BILLING_UTILITIES.filter((u) => present.has(u)).map(async (u) => [u, await this.nextPeriod(condominiumId, u, condo.billingDay ?? 1)]))),
    };
  }

  /** Período sugerido: continua do último ciclo ou, no primeiro, o último ciclo completo. */
  async nextPeriod(condominiumId: string, utility: BillingUtility, billingDay: number) {
    const last = await this.cycles.findOne({ where: { condominiumId, utility }, order: { to: 'DESC' } });
    let from: Date;
    let to: Date;
    if (last) {
      from = last.to;
      const { y, m, d } = localDate(from, APP_TIMEZONE);
      to = zonedMidnight(y, m + 1, Math.min(d, 28), APP_TIMEZONE);
    } else {
      to = cycleStart(new Date(), APP_TIMEZONE, billingDay);
      from = cycleStart(new Date(to.getTime() - DAY), APP_TIMEZONE, billingDay);
    }
    return { from, to, reference: ymd(new Date(to.getTime() - 1)).slice(0, 7) };
  }

  async saveConfig(condominiumId: string, utility: BillingUtility, dto: SaveConfigDto) {
    if (!BILLING_UTILITIES.includes(utility)) throw new BadRequestException('Tipo de medição inválido');
    await this.condos.get(condominiumId);
    const settings = this.resolveSettings(utility, dto.settings as Partial<BillingSettings>);
    const tariffId = settings.modality === 'm3_medio' ? null : (dto.tariffId ?? null);
    if (tariffId) {
      const t = await this.tariffs.findOne({ where: { id: tariffId } });
      if (!t || t.utility !== utility || t.kind !== settings.modality || (t.condominiumId && t.condominiumId !== condominiumId)) throw new BadRequestException('Tarifa não serve para esta modalidade');
    }
    const cur = await this.configs.findOne({ where: { condominiumId, utility } });
    await this.configs.save(this.configs.create({ ...cur, condominiumId, utility, tariffId, settings }));
    await this.recalculateOpen(condominiumId, utility);
    return this.setup(condominiumId);
  }

  async saveUnitSettings(condominiumId: string, dto: SaveUnitSettingsDto) {
    const ids = new Set((await this.condos.listUnits(condominiumId)).map((u) => u.id));
    if (dto.units.some((u) => !ids.has(u.unitId))) throw new BadRequestException('Unidade de outro condomínio');
    await this.unitSettings.save(dto.units.map((u) => this.unitSettings.create({ unitId: u.unitId, commonArea: u.commonArea, idealFraction: u.idealFraction ?? null })));
    await this.recalculateOpen(condominiumId);
    return this.setup(condominiumId);
  }

  private async recalculateOpen(condominiumId: string, utility?: BillingUtility) {
    for (const c of await this.cycles.find({ where: { condominiumId, status: 'aberto', ...(utility ? { utility } : {}) } })) await this.locked(c.id, () => this.recalculate(c.id));
  }

  // ------------------------------------------------------------ modelo dos documentos
  async template(condominiumId?: string | null) {
    const company = await this.templates.findOne({ where: { condominiumId: IsNull() } });
    const own = condominiumId ? await this.templates.findOne({ where: { condominiumId } }) : null;
    const base = { ...DEFAULT_TEMPLATE, ...defined(company?.settings) } as BillingTemplateSettings;
    return { resolved: { ...base, ...defined(own?.settings) } as BillingTemplateSettings, inherited: base, customized: !!own };
  }

  async saveTemplate(condominiumId: string | null, dto: TemplateDto) {
    if (condominiumId) await this.condos.get(condominiumId);
    // Guarda só o que difere do padrão: o condomínio continua acompanhando o modelo da empresa no resto.
    const base = condominiumId ? (await this.template()).resolved : DEFAULT_TEMPLATE;
    const settings = Object.fromEntries(Object.entries(defined(dto)).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(base[k as keyof BillingTemplateSettings]))) as Partial<BillingTemplateSettings>;
    const where = { condominiumId: condominiumId ?? IsNull() };
    if (!Object.keys(settings).length) await this.templates.delete(where);
    else await this.templates.save(this.templates.create({ ...(await this.templates.findOne({ where })), condominiumId, settings }));
    return this.template(condominiumId);
  }

  /** Formatos de arquivo com nome já montados nesta empresa, para usar em outro condomínio. */
  async exportFormats() {
    const all = await this.templates.find({ order: { condominiumId: 'ASC' } });
    const company = { ...DEFAULT_TEMPLATE, ...defined(all.find((t) => !t.condominiumId)?.settings) } as BillingTemplateSettings;
    const formats = new Map<string, Record<string, unknown>>();
    for (const t of all) {
      const full = { ...(t.condominiumId ? company : DEFAULT_TEMPLATE), ...defined(t.settings) } as BillingTemplateSettings;
      const name = full.exportName.trim();
      const settings = Object.fromEntries(Object.entries(full).filter(([k]) => k.startsWith('export')));
      if (name && ![...formats.values()].some((f) => JSON.stringify(f) === JSON.stringify(settings))) {
        let key = name;
        for (let n = 2; formats.has(key); n++) key = `${name} (${n})`;
        formats.set(key, settings);
      }
    }
    return [...formats].map(([name, settings]) => ({ name, settings })).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }

  /** Condomínio volta a usar o modelo da empresa. */
  async resetTemplate(condominiumId: string) {
    await this.condos.get(condominiumId);
    await this.templates.delete({ condominiumId });
    return this.template(condominiumId);
  }

  // ------------------------------------------------------------ ciclos
  /** Acesso restrito (síndico) só vê ciclos fechados. */
  async list(condominiumId: string, actor?: Actor) {
    await this.condos.get(condominiumId, actor);
    const cycles = await this.cycles.find({ where: { condominiumId, ...(actor?.condominiumId ? { status: 'fechado' as const } : {}) }, order: { to: 'DESC' } });
    const sent: { cycle_id: string; units: number; sent: number; failed: number; pending: number }[] = cycles.length
      ? await this.db.query(
          `SELECT cycle_id, count(*)::int AS units, count(*) FILTER (WHERE email_status = 'sent')::int AS sent, count(*) FILTER (WHERE email_status = 'failed')::int AS failed,
                  count(*) FILTER (WHERE consumption IS NULL AND NOT (unit->>'common')::boolean AND jsonb_array_length(meters) > 0)::int AS pending
             FROM billing_lines WHERE cycle_id = ANY($1::uuid[]) GROUP BY 1`,
          [cycles.map((c) => c.id)],
        )
      : [];
    const by = new Map(sent.map((s) => [s.cycle_id, s]));
    return cycles.map(({ snapshot: _s, history: _h, ...c }) => ({ ...c, units: by.get(c.id)?.units ?? 0, emailsSent: by.get(c.id)?.sent ?? 0, emailsFailed: by.get(c.id)?.failed ?? 0, pending: by.get(c.id)?.pending ?? 0 }));
  }

  async cycle(id: string, actor?: Actor): Promise<BillingCycle> {
    const c = await this.cycles.findOne({ where: { id } });
    if (!c) throw new NotFoundException('Fechamento não encontrado');
    this.condos.assertAccess(actor, c.condominiumId);
    if (actor?.condominiumId && c.status !== 'fechado') throw new NotFoundException('Fechamento não encontrado');
    return c;
  }

  async sortedLines(cycleId: string) {
    const n = { numeric: true };
    return (await this.lines.find({ where: { cycleId } })).sort(
      (a, b) => Number(a.unit.common) - Number(b.unit.common) || a.unit.block.localeCompare(b.unit.block, 'pt-BR', n) || a.unit.number.localeCompare(b.unit.number, 'pt-BR', n),
    );
  }

  async detail(id: string, actor?: Actor) {
    const c = await this.cycle(id, actor);
    const condo = await this.condos.get(c.condominiumId);
    const lines = await this.sortedLines(id);
    const prev = await this.cycles.findOne({ where: { condominiumId: c.condominiumId, utility: c.utility, status: 'fechado', id: Not(id) }, order: { to: 'DESC' } });
    const warnings: string[] = [];
    if (c.status === 'aberto') {
      if (prev && prev.to < c.from) warnings.push(`Há dias sem cobrança entre o fechamento anterior (até ${dateBr(new Date(prev.to.getTime() - 1))}) e este ciclo.`);
      if (c.totals.volumeDifference != null && c.totals.volumeDifference < 0) warnings.push('A soma das unidades passou do volume da conta. Confira as leituras e o volume informado.');
      const main = c.snapshot.mainMeter;
      if (main && c.bill.volume && Math.abs(main - c.bill.volume) / c.bill.volume > 0.05) warnings.push(`O medidor geral registrou ${r3(main).toLocaleString('pt-BR')} no ciclo, diferente da conta. Confira se as datas são as mesmas.`);
      if (c.totals.difference != null && c.totals.difference < 0) warnings.push(`As unidades somam ${brl(-c.totals.difference)} a mais que a conta da concessionária.`);
    }
    const tol = c.snapshot.settings?.toleranceDays ?? 3;
    // Colaborador restrito ao condomínio não precisa do histórico interno de alterações.
    return {
      ...c,
      history: actor?.condominiumId ? [] : c.history,
      condominium: { id: condo.id, name: condo.name },
      warnings,
      lines: lines.map((l) => ({ ...l, pending: l.meters.some((m) => m.consumption === null) && !l.unit.common, warnings: lineWarnings(l, c.from, tol) })),
    };
  }

  private async assertPeriod(condominiumId: string, utility: BillingUtility, reference: string, from: Date, to: Date, except?: string) {
    if (!(to > from)) throw new BadRequestException('O fim do ciclo precisa ser depois do início');
    if (to.getTime() - from.getTime() > 100 * DAY) throw new BadRequestException('O ciclo pode ter no máximo 100 dias');
    for (const o of await this.cycles.find({ where: { condominiumId, utility } })) {
      if (o.id === except) continue;
      if (o.reference === reference) throw new ConflictException(`Já existe um fechamento de ${reference.split('-').reverse().join('/')}`);
      if (o.from < to && o.to > from) throw new ConflictException(`O período se sobrepõe ao fechamento de ${o.reference.split('-').reverse().join('/')}`);
    }
  }

  private event(actor: Actor | undefined, action: CycleEvent['action'], detail: string): CycleEvent {
    return { at: new Date().toISOString(), by: actor?.name ?? null, action, detail };
  }

  private async log(id: string, e: CycleEvent) {
    await this.db.query(`UPDATE billing_cycles SET history = history || $2::jsonb WHERE id = $1`, [id, JSON.stringify([e])]);
  }

  async logSent(id: string, actor: Actor | undefined, detail: string) {
    await this.log(id, this.event(actor, 'enviado', detail));
  }

  async create(condominiumId: string, dto: CreateCycleDto, actor?: Actor) {
    return this.locked(`condo:${condominiumId}`, async () => {
      await this.condos.get(condominiumId, actor);
      await this.assertPeriod(condominiumId, dto.utility, dto.reference, dto.from, dto.to);
      const c = await this.cycles.save(
        this.cycles.create({ condominiumId, utility: dto.utility, reference: dto.reference, from: dto.from, to: dto.to, dueDate: dto.dueDate ?? null, bill: defined(dto.bill), history: [this.event(actor, 'criado', 'Fechamento criado')] }),
      );
      await this.recalculate(c.id);
      return this.detail(c.id);
    });
  }

  private async open(id: string) {
    const c = await this.cycle(id);
    if (c.status !== 'aberto') throw new ConflictException('Este ciclo está fechado. Reabra para alterar.');
    return c;
  }

  async update(id: string, dto: UpdateCycleDto, actor?: Actor) {
    const { condominiumId } = await this.cycle(id);
    return this.locked(`condo:${condominiumId}`, () =>
      this.locked(id, async () => {
        const c = await this.open(id);
        const next = { from: dto.from ?? c.from, to: dto.to ?? c.to, reference: dto.reference ?? c.reference, dueDate: dto.dueDate === undefined ? c.dueDate : dto.dueDate, bill: dto.bill ? { ...c.bill, ...defined(dto.bill) } : c.bill };
        await this.assertPeriod(c.condominiumId, c.utility, next.reference, next.from, next.to, id);
        const what = [
          dto.bill && next.bill.total !== c.bill.total && `valor da conta: ${next.bill.total == null ? 'vazio' : brl(next.bill.total)}`,
          dto.bill && next.bill.volume !== c.bill.volume && `volume da conta: ${next.bill.volume ?? 'vazio'}`,
          (next.from.getTime() !== c.from.getTime() || next.to.getTime() !== c.to.getTime()) && `período: ${dateBr(next.from)} a ${dateBr(new Date(next.to.getTime() - 1))}`,
          next.dueDate !== c.dueDate && `vencimento: ${next.dueDate?.split('-').reverse().join('/') ?? 'vazio'}`,
        ].filter(Boolean);
        await this.cycles.update({ id }, next);
        if (what.length) await this.log(id, this.event(actor, 'alterado', what.join('; ')));
        await this.recalculate(id);
        return this.detail(id);
      }),
    );
  }

  async remove(id: string) {
    return this.locked(id, async () => {
      const c = await this.open(id);
      if (c.revision > 0) throw new ConflictException('Este ciclo já foi fechado uma vez e não pode ser excluído. Corrija e feche de novo.');
      await this.cycles.delete({ id });
    });
  }

  async refresh(id: string) {
    return this.locked(id, async () => {
      await this.open(id);
      await this.recalculate(id);
      return this.detail(id);
    });
  }

  /** Refaz leituras e valores do ciclo aberto com as regras atuais do condomínio. */
  private async recalculate(id: string) {
    const c = await this.open(id);
    const { condominiumId, utility, from } = c;
    const to = new Date(Math.min(c.to.getTime(), Date.now()));
    const [units, config, unitCfg, saved] = await Promise.all([
      this.condos.listUnits(condominiumId),
      this.configs.findOne({ where: { condominiumId, utility } }),
      this.unitSettings.find(),
      this.lines.find({ where: { cycleId: id } }),
    ]);
    const settings = this.resolveSettings(utility, config?.settings);
    const cfgByUnit = new Map(unitCfg.map((s) => [s.unitId, s]));
    const of = (list: Meter[], main: boolean) => list.filter((m) => m.active && (m.utility as string) === utility && !!m.settings?.mainMeter === main);
    const meters = units.flatMap((u) => of(u.meters, false));
    const mains = units.flatMap((u) => of(u.meters, true));

    const started = to > from;
    const back = new Date(from.getTime() - 90 * DAY);
    const [per, past, previous, history] = await Promise.all([
      started ? this.condos.meterPeriod([...meters, ...mains], from, to) : new Map(),
      this.condos.meterPeriod(meters, back, from),
      this.previousClosing(condominiumId, utility, from),
      this.dailyHistory(condominiumId, utility, from, settings.averageCycles),
    ]);
    const average = (m: Meter): number | null => {
      if (history.has(m.id)) return history.get(m.id)!;
      const p = past.get(m.id);
      if (!p?.initial || !p.final || p.consumption === null) return null;
      const days = (p.final.time.getTime() - Math.max(p.initial.time.getTime(), back.getTime())) / DAY;
      return days >= 7 ? p.consumption / days : null;
    };

    const savedByUnit = new Map(saved.map((l) => [l.unitId, l]));
    const days = (to.getTime() - from.getTime()) / DAY;
    const rows = units
      .map((u) => ({ u, own: of(u.meters, false), s: cfgByUnit.get(u.id), line: savedByUnit.get(u.id) }))
      .filter((x) => x.own.length || (settings.includeWithoutMeter && !of(x.u.meters, true).length && !x.s?.commonArea))
      .map(({ u, own, s, line }) => {
        const overrides = Object.fromEntries(Object.entries(line?.overrides ?? {}).filter(([k]) => own.some((m) => m.id === k)));
        const cycleMeters: LineMeter[] = own.map((m) => {
          const daily = average(m);
          const r = meterCycle({ period: per.get(m.id) ?? null, from, to, previous: previous.get(m.id) ?? null, dailyAverage: daily, override: overrides[m.id] ?? null, toleranceDays: settings.toleranceDays });
          return {
            meterId: m.id, code: m.code, unit: m.unit,
            initial: r.initial?.value ?? null, initialAt: r.initial?.time.toISOString() ?? null,
            // Consumo estimado: mostra a leitura estimada em que o ciclo termina.
            final: r.closing?.estimated ? r.closing.value : (r.final?.value ?? null), finalAt: r.closing?.estimated ? null : (r.final?.time.toISOString() ?? null),
            measured: r.measured, consumption: r.consumption, situation: r.situation, source: r.source, suggested: r.suggested,
            expected: daily === null ? null : r3(daily * days), closing: r.closing, carried: r.carried,
            replacements: (per.get(m.id)?.replacements ?? []).map((x: SwapSummary) => ({ at: x.data.toISOString(), oldCode: x.medidor_retirado, oldReading: x.leitura_retirada, newCode: x.medidor_instalado, newReading: x.leitura_instalacao })),
          };
        });
        const missing = cycleMeters.some((m) => m.consumption === null);
        const volume = missing ? null : r3(cycleMeters.reduce((n, m) => n + m.consumption!, 0));
        const unit = { label: u.label, block: u.block, number: u.number, externalCode: u.externalCode, responsibleName: u.responsibleName, email: u.email, common: s?.commonArea ?? false, idealFraction: s?.idealFraction ?? null };
        return { unitId: u.id, unit, meters: cycleMeters, overrides, adjustment: line?.adjustment ?? null, volume, line };
      });

    let tariff: { id: string; name: string; validFrom: string; definition: TariffDefinition } | null = null;
    const extra: string[] = [];
    if (settings.modality !== 'm3_medio' && config?.tariffId) {
      const t = await this.tariffs.findOne({ where: { id: config.tariffId } });
      const lastDay = ymd(new Date(c.to.getTime() - 1));
      const v = t && tariffVersionAt(t.versions, lastDay);
      if (t && v) tariff = { id: t.id, name: t.name, ...v };
      else if (t) extra.push(`A tarifa "${t.name}" não tem tabela em vigor em ${lastDay.split('-').reverse().join('/')}`);
    }
    const result = calculate(
      rows.map((r) => ({ id: r.unitId, volume: r.volume, common: r.unit.common, idealFraction: r.unit.idealFraction, adjustment: r.adjustment?.amount ?? 0, adjustmentLabel: r.adjustment?.reason })),
      settings,
      { total: c.bill.total ?? null, volume: c.bill.volume ?? null },
      tariff?.definition ?? null,
      settings.chargedUnit,
    );
    if (!config) extra.unshift('Escolha a modalidade de cobrança nas regras do condomínio');
    if (!rows.length) extra.push('Nenhuma unidade tem medidor deste tipo');
    const errors = extra.length && !tariff && settings.modality !== 'm3_medio' && config?.tariffId ? [...extra, ...result.errors.filter((e) => !/^Escolha a/.test(e))] : [...extra, ...result.errors];
    const mainSum = mains.map((m) => per.get(m.id)?.consumption ?? null).filter((v): v is number => v !== null);
    const amounts = new Map(result.units.map((x) => [x.id, x]));

    await this.db.transaction(async (m) => {
      const [row] = await m.query(`SELECT status FROM billing_cycles WHERE id = $1 FOR UPDATE`, [id]);
      if (row?.status !== 'aberto') throw new ConflictException('Este ciclo está fechado. Reabra para alterar.');
      const keep = rows.map((r) => r.line?.id).filter((x): x is string => !!x);
      await m.query(`DELETE FROM billing_lines WHERE cycle_id = $1 AND NOT (id = ANY($2::uuid[]))`, [id, keep]);
      await m.save(
        BillingLine,
        rows.map((r) => {
          const a = amounts.get(r.unitId)!;
          return m.create(BillingLine, {
            ...(r.line ? { id: r.line.id } : {}),
            cycleId: id, unitId: r.unitId, unit: r.unit, meters: r.meters, overrides: r.overrides, adjustment: r.adjustment, consumption: r.volume,
            amounts: { chargedVolume: a.chargedVolume, consumption: a.consumptionAmount, difference: a.differenceAmount, fee: a.feeAmount, adjustment: a.adjustmentAmount, breakdown: a.breakdown },
            total: a.total,
          });
        }),
        { chunk: 200 },
      );
      await m.update(BillingCycle, { id }, {
        snapshot: { settings, tariff, mainMeter: mainSum.length ? r3(mainSum.reduce((a, b) => a + b, 0)) : null, measuredUnit: utility === 'energy' ? 'kWh' : 'm³' } as never,
        totals: result.totals as never,
        errors: errors as never,
      });
    });
  }

  /** Leitura em que cada medidor terminou no fechamento que acaba onde este começa. */
  private async previousClosing(condominiumId: string, utility: string, from: Date) {
    const rows: { meters: LineMeter[] }[] = await this.db.query(
      `SELECT l.meters FROM billing_lines l JOIN billing_cycles c ON c.id = l.cycle_id
        WHERE c.condominium_id = $1 AND c.utility = $2 AND c.status = 'fechado' AND c.period_to = $3`,
      [condominiumId, utility, from],
    );
    return new Map(rows.flatMap((r) => r.meters.filter((m) => m.closing).map((m) => [m.meterId, m.closing!] as const)));
  }

  /** Consumo médio por dia de cada medidor nos últimos fechamentos (só com leitura de verdade). */
  private async dailyHistory(condominiumId: string, utility: string, before: Date, cycles: number) {
    const rows: { meters: LineMeter[]; days: number }[] = await this.db.query(
      `SELECT l.meters, extract(epoch FROM c.period_to - c.period_from)::float8 / 86400 AS days
         FROM billing_lines l JOIN (
           SELECT * FROM billing_cycles WHERE condominium_id = $1 AND utility = $2 AND status = 'fechado' AND period_to <= $3 ORDER BY period_to DESC LIMIT $4
         ) c ON c.id = l.cycle_id`,
      [condominiumId, utility, before, cycles],
    );
    const acc = new Map<string, { v: number; d: number }>();
    for (const r of rows)
      for (const m of r.meters) {
        if (m.source !== 'leitura' || m.consumption === null) continue;
        const a = acc.get(m.meterId) ?? { v: 0, d: 0 };
        acc.set(m.meterId, { v: a.v + m.consumption, d: a.d + r.days });
      }
    return new Map([...acc].map(([k, a]) => [k, a.v / a.d]));
  }

  private async openLine(cycleId: string, lineId: string) {
    await this.open(cycleId);
    const l = await this.lines.findOne({ where: { id: lineId, cycleId } });
    if (!l) throw new NotFoundException('Unidade não encontrada neste fechamento');
    return l;
  }

  /** Autoriza o consumo pela média (ou informado) quando falta leitura; fica registrado quem autorizou. */
  async setOverride(cycleId: string, lineId: string, dto: OverrideDto, actor?: Actor) {
    return this.locked(cycleId, async () => {
      const l = await this.openLine(cycleId, lineId);
      const m = l.meters.find((x) => x.meterId === dto.meterId);
      if (!m) throw new NotFoundException('Medidor não encontrado nesta unidade');
      const overrides = { ...l.overrides };
      const label = `${l.unit.label} (${m.code})`;
      if (dto.mode === 'limpar') {
        delete overrides[m.meterId];
        await this.log(cycleId, this.event(actor, 'consumo', `${label}: voltou a usar a leitura`));
      } else {
        const value = dto.mode === 'media' ? (m.suggested ?? m.expected) : dto.value!;
        if (value === null || value === undefined) throw new BadRequestException('Este medidor ainda não tem histórico para calcular a média. Informe o consumo.');
        overrides[m.meterId] = this.override(dto.mode, value, dto.reason!, actor);
        await this.log(cycleId, this.event(actor, dto.mode === 'media' ? 'media' : 'consumo', `${label}: consumo ${value.toLocaleString('pt-BR')} ${dto.mode === 'media' ? 'pela média' : 'informado'}. Motivo: ${dto.reason}`));
      }
      await this.lines.update({ id: l.id }, { overrides: overrides as never });
      await this.recalculate(cycleId);
      return this.detail(cycleId);
    });
  }

  private override(mode: 'media' | 'manual', value: number, reason: string, actor?: Actor): MeterOverride {
    return { mode, value, reason, by: actor?.name ?? null, at: new Date().toISOString() };
  }

  /** Autoriza a média para todos os medidores pendentes que têm histórico. */
  async averageAll(cycleId: string, reason: string, actor?: Actor) {
    return this.locked(cycleId, async () => {
      await this.open(cycleId);
      const done: string[] = [];
      for (const l of await this.sortedLines(cycleId)) {
        const pend = l.meters.filter((m) => m.consumption === null && m.suggested !== null);
        if (!pend.length) continue;
        await this.lines.update({ id: l.id }, { overrides: { ...l.overrides, ...Object.fromEntries(pend.map((m) => [m.meterId, this.override('media', m.suggested!, reason, actor)])) } as never });
        done.push(...pend.map((m) => `${l.unit.label} (${m.suggested!.toLocaleString('pt-BR')})`));
      }
      if (!done.length) throw new BadRequestException('Nenhum medidor pendente tem histórico para usar a média');
      await this.log(cycleId, this.event(actor, 'media', `Média autorizada para ${done.join(', ')}. Motivo: ${reason}`));
      await this.recalculate(cycleId);
      return this.detail(cycleId);
    });
  }

  async setAdjustment(cycleId: string, lineId: string, dto: AdjustmentDto, actor?: Actor) {
    return this.locked(cycleId, async () => {
      const l = await this.openLine(cycleId, lineId);
      if (l.unit.common) throw new BadRequestException('Área comum não é cobrada');
      const adjustment = dto.amount === 0 ? null : { amount: dto.amount, reason: dto.reason!, by: actor?.name ?? null, at: new Date().toISOString() };
      await this.lines.update({ id: l.id }, { adjustment: adjustment as never });
      await this.log(cycleId, this.event(actor, 'ajuste', `${l.unit.label}: ${adjustment ? `${brl(dto.amount)} (${dto.reason})` : 'ajuste removido'}`));
      await this.recalculate(cycleId);
      return this.detail(cycleId);
    });
  }

  async close(id: string, expectedTotal: number, actor?: Actor) {
    return this.locked(id, async () => {
      await this.recalculate(id);
      const c = await this.cycle(id);
      if (c.to.getTime() > Date.now()) throw new BadRequestException('O ciclo ainda não terminou');
      if (c.errors.length) throw new BadRequestException(c.errors.join('; '));
      const lines = await this.sortedLines(id);
      const pending = lines.filter((l) => l.meters.some((m) => m.consumption === null && PENDING_SITUATIONS.includes(m.situation)));
      if (pending.length) throw new BadRequestException(`Falta decidir o consumo de ${pending.length === 1 ? '1 unidade' : `${pending.length} unidades`}: ${pending.slice(0, 8).map((l) => l.unit.label).join(', ')}${pending.length > 8 ? '…' : ''}`);
      const total = c.totals.charged ?? 0;
      if (Math.abs(total - expectedTotal) > 0.004) throw new ConflictException(`O cálculo mudou com leituras novas: o total agora é ${brl(total)}. Confira e feche de novo.`);
      // Os envios anteriores valem para a versão anterior: depois de refazer, precisa enviar outra vez.
      if (c.revision > 0) await this.db.query(`UPDATE billing_lines SET email_status = NULL, email_detail = NULL WHERE cycle_id = $1`, [id]);
      await this.cycles.update({ id }, { status: 'fechado', closedAt: new Date(), closedBy: actor?.name ?? null, revision: c.revision + 1 });
      await this.log(id, this.event(actor, 'fechado', `${lines.filter((l) => !l.unit.common).length} unidades, total de ${brl(total)}${c.revision ? ` (versão ${c.revision + 1})` : ''}`));
      const detail = await this.detail(id);
      this.events.emit(Events.BILLING_CLOSED, this.publicCycle(detail));
      return detail;
    });
  }

  async reopen(id: string, reason: string, actor?: Actor) {
    return this.locked(id, async () => {
      const c = await this.cycle(id);
      if (c.status !== 'fechado') throw new ConflictException('Este ciclo já está aberto');
      const later = (await this.cycles.find({ where: { condominiumId: c.condominiumId, utility: c.utility, status: 'fechado' } })).filter((o) => o.from >= c.to);
      if (later.length) throw new ConflictException(`Reabra antes o ciclo de ${later[0].reference.split('-').reverse().join('/')}: ele parte das leituras deste.`);
      await this.cycles.update({ id }, { status: 'aberto', closedAt: null, closedBy: null });
      await this.log(id, this.event(actor, 'reaberto', reason));
      return this.detail(id);
    });
  }

  // ------------------------------------------------------------ integração e histórico
  /** A API v1 só entrega ciclos fechados. */
  async closedOnly(id: string) {
    if ((await this.cycle(id)).status !== 'fechado') throw new NotFoundException('Fechamento não encontrado');
  }

  /** Formato entregue aos outros sistemas (webhook e API v1). */
  publicCycle(c: Awaited<ReturnType<BillingService['detail']>>) {
    return {
      id: c.id, condominium: c.condominium, utility: c.utility, reference: c.reference, period: { from: c.from, to: c.to }, dueDate: c.dueDate, status: c.status, version: c.revision, closedAt: c.closedAt,
      modality: c.snapshot.settings?.modality ?? null, chargedUnit: c.snapshot.settings?.chargedUnit ?? null, bill: { total: c.bill.total ?? null, volume: c.bill.volume ?? null }, totals: c.totals,
      units: c.lines.filter((l) => !l.unit.common).map((l) => ({
        lineId: l.id, unitId: l.unitId, label: l.unit.label, block: l.unit.block, number: l.unit.number, externalCode: l.unit.externalCode, responsibleName: l.unit.responsibleName, email: l.unit.email,
        consumption: l.consumption, estimated: l.meters.some((m) => m.source !== 'leitura'), meters: l.meters.map((m) => ({ code: m.code, initial: m.initial, final: m.final, consumption: m.consumption, source: m.source, replacements: m.replacements ?? [] })),
        amounts: l.amounts, total: l.total,
      })),
    };
  }

  /** Fechados da empresa, para a API v1. */
  async closedCycles(condominiumId?: string) {
    const list = await this.cycles.find({ where: { status: 'fechado', ...(condominiumId ? { condominiumId } : {}) }, order: { to: 'DESC' }, take: 500 });
    return list.map((c) => ({ id: c.id, condominiumId: c.condominiumId, utility: c.utility, reference: c.reference, from: c.from, to: c.to, dueDate: c.dueDate, version: c.revision, closedAt: c.closedAt, total: c.totals.charged ?? 0 }));
  }

  /** Base para prever a conta de uma unidade antes do fechamento; nulo se a cobrança não está configurada. */
  async estimateBase(condominiumId: string, utility: BillingUtility): Promise<EstimateBase | null> {
    const config = await this.configs.findOne({ where: { condominiumId, utility } });
    if (!config) return null;
    const cfg = this.resolveSettings(utility, config.settings);
    const [tariff, cycle] = await Promise.all([
      cfg.modality !== 'm3_medio' && config.tariffId ? this.tariffs.findOne({ where: { id: config.tariffId } }) : null,
      this.cycles.findOne({ where: { condominiumId, utility, status: 'fechado' }, order: { to: 'DESC' } }),
    ]);
    const units = cycle ? (await this.lines.find({ where: { cycleId: cycle.id }, select: { id: true, unit: true, consumption: true } })).filter((l) => !l.unit.common && l.consumption !== null).length : 0;
    return {
      cfg,
      tariff: (tariff && tariffVersionAt(tariff.versions, ymd(new Date()))?.definition) || null,
      last: cycle && { averagePrice: cycle.totals.averagePrice ?? null, differenceShared: cycle.totals.differenceShared ?? 0, unitsVolume: cycle.totals.unitsVolume ?? 0, units },
    };
  }

  /**
   * Consumo de cada unidade nos últimos 12 fechamentos até este (inclusive), para o gráfico da filipeta.
   * `since`: só fechamentos que terminam depois desta data (via do morador, que não vê os anteriores a ele).
   */
  async unitHistory(c: BillingCycle, since?: Date) {
    const rows: { unit_id: string; reference: string; consumption: number }[] = await this.db.query(
      `SELECT l.unit_id, c.reference, l.consumption FROM billing_lines l JOIN (
         SELECT id, reference, period_to FROM billing_cycles WHERE condominium_id = $1 AND utility = $2 AND (status = 'fechado' OR id = $4) AND period_to <= $3 AND period_to > coalesce($5::timestamptz, '-infinity') ORDER BY period_to DESC LIMIT 12
       ) c ON c.id = l.cycle_id WHERE l.consumption IS NOT NULL ORDER BY c.period_to`,
      [c.condominiumId, c.utility, c.to, c.id, since ?? null],
    );
    const out = new Map<string, { reference: string; consumption: number }[]>();
    for (const r of rows) out.set(r.unit_id, [...(out.get(r.unit_id) ?? []), { reference: r.reference, consumption: Number(r.consumption) }]);
    return out;
  }
}
