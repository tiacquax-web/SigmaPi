/**
 * Cálculo da cobrança individual (sem banco, só contas). Valores em reais com 2 casas:
 * por dentro tudo é somado em centavos para o total das unidades bater com a conta.
 */
export type Modality = 'm3_medio' | 'concessionaria' | 'propria';
/** No m³ médio, por quanto a conta é dividida: volume da conta ou soma das unidades cobradas. */
export type AverageBase = 'conta' | 'unidades';
/** Destino da diferença entre a conta e o que foi calculado para as unidades. */
export type DifferenceMode = 'condominio' | 'igual' | 'consumo' | 'excedente' | 'fracao';
export type VolumeRounding = 'exato' | 'inteiro' | 'truncado';

export interface TariffTier {
  /** Até quantos m³ (ou kWh) vale a faixa; nulo = sem limite (última). */
  upTo: number | null;
  /** Preço por m³ na faixa ou, com `fixed`, valor fixo cobrado mesmo sem consumo (tarifa mínima). */
  price: number;
  /** Esgoto por m³ (ou fixo) desta faixa. Vazio = usa o percentual de esgoto da tarifa. */
  sewagePrice?: number | null;
  fixed?: boolean;
}

export interface TariffDefinition {
  /** progressiva: cada faixa cobra só o que cai nela; unica: o preço da faixa atingida vale para tudo. */
  mode: 'progressiva' | 'unica';
  tiers: TariffTier[];
  /** Esgoto em % do valor da água (ex.: 100). */
  sewagePercent?: number | null;
  /** Tarifa básica/assinatura por unidade, em R$. */
  fixedFee?: number | null;
}

export interface BreakdownItem {
  label: string;
  quantity: number | null;
  unitPrice: number | null;
  amount: number;
}

export interface CalcConfig {
  modality: Modality;
  averageBase: AverageBase;
  differenceMode: DifferenceMode;
  /** Com a diferença pelo excedente: a partir de quantos m³ o consumo conta como excedente. */
  excessFrom: number;
  /** Devolver às unidades quando elas somam mais que a conta (diferença negativa). */
  shareCredit: boolean;
  rounding: VolumeRounding;
  /** Multiplica o consumo antes de cobrar (ex.: gás medido em m³ e cobrado em kg). */
  conversionFactor: number;
  serviceFee: number;
  serviceFeeLabel: string;
}

export interface CalcUnit {
  id: string;
  /** Consumo do ciclo; nulo = ainda sem leitura válida. */
  volume: number | null;
  /** Área comum medida: aparece no cálculo, mas não é cobrada. */
  common: boolean;
  idealFraction: number | null;
  adjustment: number;
  adjustmentLabel?: string | null;
}

export interface CalcResult {
  units: {
    id: string;
    chargedVolume: number | null;
    consumptionAmount: number;
    differenceAmount: number;
    feeAmount: number;
    adjustmentAmount: number;
    total: number;
    breakdown: BreakdownItem[];
  }[];
  totals: {
    billAmount: number | null;
    billVolume: number | null;
    unitsVolume: number;
    commonVolume: number;
    /** Volume da conta que não passou por nenhum medidor individual. */
    volumeDifference: number | null;
    averagePrice: number | null;
    consumptionAmount: number;
    /** Conta menos o calculado para as unidades (negativa = unidades somam mais que a conta). */
    difference: number | null;
    differenceShared: number;
    differenceKept: number | null;
    fees: number;
    adjustments: number;
    charged: number;
  };
  errors: string[];
}

const cents = (v: number) => Math.round((v + Number.EPSILON * Math.sign(v)) * 100);
const reais = (c: number) => c / 100;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** Divide `total` centavos pelos pesos; as sobras de arredondamento vão para as maiores frações. */
export function splitCents(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!weights.length || sum <= 0) return weights.map(() => 0);
  const sign = total < 0 ? -1 : 1;
  const abs = Math.abs(total);
  const exact = weights.map((w) => (abs * w) / sum);
  const out = exact.map((x) => Math.floor(x + 1e-9));
  let left = abs - out.reduce((a, b) => a + b, 0);
  const order = exact.map((x, i) => ({ i, f: x - out[i] })).filter((x) => weights[x.i] > 0).sort((a, b) => b.f - a.f || a.i - b.i);
  for (let k = 0; left > 0; k++, left--) out[order[k % order.length].i]++;
  return out.map((x) => (x === 0 ? 0 : x * sign));
}

export function roundVolume(v: number, mode: VolumeRounding): number {
  if (mode === 'inteiro') return Math.round(v);
  if (mode === 'truncado') return Math.floor(v + 1e-9);
  return r3(v);
}

/** Problemas que impedem usar a tabela de tarifas. */
export function validateTariff(d: TariffDefinition): string[] {
  const errors: string[] = [];
  if (!d.tiers?.length) return ['Informe pelo menos uma faixa'];
  let prev = 0;
  d.tiers.forEach((t, i) => {
    const last = i === d.tiers.length - 1;
    if (last && t.upTo !== null) errors.push('A última faixa precisa ficar sem limite, para cobrir qualquer consumo');
    if (last && t.fixed && d.tiers.length > 1) errors.push('A última faixa não pode ter valor fixo');
    if (!last && t.upTo === null) errors.push(`A faixa ${i + 1} precisa de um limite`);
    if (t.upTo !== null) {
      if (t.upTo <= prev) errors.push(`O limite da faixa ${i + 1} precisa ser maior que o da anterior`);
      prev = t.upTo;
    }
  });
  return errors;
}

const fmt = (v: number) => String(r3(v)).replace('.', ',');

/** Valor de um consumo pela tabela (água e, se houver, esgoto). */
export function tariffCharge(volume: number, d: TariffDefinition, unit = 'm³'): { amount: number; items: BreakdownItem[] } {
  const items: BreakdownItem[] = [];
  const add = (label: string, quantity: number | null, unitPrice: number | null, value: number) => {
    const amount = reais(cents(value));
    if (amount !== 0) items.push({ label, quantity, unitPrice, amount });
  };
  if (d.fixedFee) add('Tarifa básica', null, null, d.fixedFee);

  const simple = d.tiers.length === 1;
  const lines: { label: string; qty: number | null; tier: TariffTier }[] = [];
  let from = 0;
  if (d.mode === 'unica') {
    const i = d.tiers.findIndex((t) => t.upTo === null || volume <= t.upTo);
    const t = d.tiers[i < 0 ? d.tiers.length - 1 : i];
    lines.push({ label: simple ? 'Consumo' : `Faixa ${t.upTo === null ? 'mais alta' : `até ${fmt(t.upTo)} ${unit}`}`, qty: t.fixed ? null : volume, tier: t });
  } else {
    for (const t of d.tiers) {
      const top = t.upTo ?? Infinity;
      const qty = Math.max(0, Math.min(volume, top) - from);
      const range = simple ? 'Consumo' : t.upTo === null ? `Acima de ${fmt(from)} ${unit}` : from === 0 ? `Até ${fmt(top)} ${unit}` : `De ${fmt(from)} a ${fmt(top)} ${unit}`;
      if (t.fixed && (qty > 0 || from === 0)) lines.push({ label: `${range} (mínimo)`, qty: null, tier: t });
      else if (qty > 0) lines.push({ label: range, qty: r3(qty), tier: t });
      from = top;
    }
  }
  let sewage = 0;
  let sewageByTier = false;
  for (const l of lines) {
    const q = l.qty ?? 1;
    add(l.label, l.qty, l.qty === null ? null : l.tier.price, q * l.tier.price);
    if (l.tier.sewagePrice !== undefined && l.tier.sewagePrice !== null) {
      sewageByTier = true;
      sewage += q * l.tier.sewagePrice;
    } else sewage += (q * l.tier.price * (d.sewagePercent ?? 0)) / 100;
  }
  add(!sewageByTier && d.sewagePercent ? `Esgoto (${fmt(d.sewagePercent)}%)` : 'Esgoto', null, null, sewage);
  return { amount: reais(items.reduce((n, i) => n + cents(i.amount), 0)), items };
}

/** Calcula o ciclo inteiro. Erros impedem fechar, mas o que der para calcular é devolvido. */
export function calculate(units: CalcUnit[], cfg: CalcConfig, bill: { total: number | null; volume: number | null }, tariff: TariffDefinition | null, unitName = 'm³'): CalcResult {
  const errors: string[] = [];
  const factor = cfg.conversionFactor > 0 ? cfg.conversionFactor : 1;
  const vol = units.map((u) => (u.volume === null ? null : roundVolume(u.volume * factor, cfg.rounding)));
  const charged = units.map((u, i) => !u.common && vol[i] !== null);
  const sum = (pick: (i: number) => boolean) => r3(units.reduce((n, _u, i) => n + (pick(i) ? (vol[i] ?? 0) : 0), 0));
  const unitsVolume = sum((i) => charged[i]);
  const commonVolume = sum((i) => units[i].common);
  const billCents = bill.total === null ? null : cents(bill.total);

  const base = units.map(() => 0);
  const breakdown: BreakdownItem[][] = units.map(() => []);
  let averagePrice: number | null = null;

  if (cfg.modality === 'm3_medio') {
    const divisor = cfg.averageBase === 'conta' ? bill.volume : unitsVolume;
    if (billCents === null) errors.push('Informe o valor da conta da concessionária');
    else if (!divisor || divisor <= 0) errors.push(cfg.averageBase === 'conta' ? 'Informe o consumo que veio na conta da concessionária' : 'As unidades não têm consumo para dividir a conta');
    else {
      averagePrice = reais(billCents) / divisor;
      const byUnits = cfg.averageBase === 'unidades' ? splitCents(billCents, vol.map((v, i) => (charged[i] ? v! : 0))) : null;
      units.forEach((_u, i) => {
        if (!charged[i]) return;
        base[i] = byUnits ? byUnits[i] : cents(vol[i]! * averagePrice!);
        if (base[i]) breakdown[i].push({ label: 'Consumo', quantity: vol[i], unitPrice: averagePrice, amount: reais(base[i]) });
      });
    }
  } else if (!tariff) {
    errors.push(cfg.modality === 'propria' ? 'Escolha a tarifa própria do condomínio' : 'Escolha a tabela de tarifas da concessionária');
  } else {
    units.forEach((_u, i) => {
      if (!charged[i]) return;
      const c = tariffCharge(vol[i]!, tariff, unitName);
      base[i] = cents(c.amount);
      breakdown[i].push(...c.items);
    });
  }

  const consumption = base.reduce((a, b) => a + b, 0);
  const difference = billCents === null || errors.length ? null : billCents - consumption;
  let shared = units.map(() => 0);
  let weights: number[] = [];
  const share = difference !== null && cfg.differenceMode !== 'condominio' && (difference > 0 || (difference < 0 && cfg.shareCredit));
  if (share) {
    const weight = (u: CalcUnit, v: number) => ({ igual: 1, consumo: v, excedente: r3(Math.max(0, v - cfg.excessFrom)), fracao: u.idealFraction ?? 0 })[cfg.differenceMode as Exclude<DifferenceMode, 'condominio'>];
    weights = units.map((u, i) => (charged[i] ? weight(u, vol[i]!) : 0));
    if (cfg.differenceMode === 'fracao' && units.some((u, i) => charged[i] && !u.idealFraction)) errors.push('Preencha a fração ideal de todas as unidades para dividir a diferença por fração');
    else if (weights.every((w) => w <= 0)) errors.push(cfg.differenceMode === 'excedente' ? `Nenhuma unidade passou de ${fmt(cfg.excessFrom)} ${unitName}: escolha outro destino para a diferença da conta` : 'Não há como dividir a diferença: as unidades não têm consumo');
    else shared = splitCents(difference!, weights);
  }
  const sharedSum = shared.reduce((a, b) => a + b, 0);
  const fee = cents(cfg.serviceFee || 0);

  let fees = 0;
  let adjustments = 0;
  let total = 0;
  const out = units.map((u, i) => {
    const f = charged[i] ? fee : 0;
    const adj = u.common ? 0 : cents(u.adjustment || 0);
    if (shared[i] && cfg.differenceMode === 'excedente') breakdown[i].push({ label: `Excedente de ${fmt(cfg.excessFrom)} ${unitName}`, quantity: weights[i], unitPrice: reais(sharedSum) / weights.reduce((a, b) => a + b, 0), amount: reais(shared[i]) });
    else if (shared[i]) breakdown[i].push({ label: shared[i] > 0 ? 'Rateio da diferença da conta (área comum)' : 'Crédito da diferença da conta', quantity: null, unitPrice: null, amount: reais(shared[i]) });
    if (f) breakdown[i].push({ label: cfg.serviceFeeLabel || 'Taxa de leitura', quantity: null, unitPrice: null, amount: reais(f) });
    if (adj) breakdown[i].push({ label: u.adjustmentLabel || (adj > 0 ? 'Acréscimo' : 'Desconto'), quantity: null, unitPrice: null, amount: reais(adj) });
    const t = base[i] + shared[i] + f + adj;
    if (t < 0) errors.push('Há unidade com total negativo: reveja o ajuste');
    fees += f;
    adjustments += adj;
    total += t;
    return { id: u.id, chargedVolume: vol[i], consumptionAmount: reais(base[i]), differenceAmount: reais(shared[i]), feeAmount: reais(f), adjustmentAmount: reais(adj), total: reais(t), breakdown: breakdown[i] };
  });
  return {
    units: out,
    totals: {
      billAmount: billCents === null ? null : reais(billCents),
      billVolume: bill.volume,
      unitsVolume,
      commonVolume,
      volumeDifference: bill.volume === null ? null : r3(bill.volume - unitsVolume - commonVolume),
      averagePrice,
      consumptionAmount: reais(consumption),
      difference: difference === null ? null : reais(difference),
      differenceShared: reais(sharedSum),
      differenceKept: difference === null ? null : reais(difference - sharedSum),
      fees: reais(fees),
      adjustments: reais(adjustments),
      charged: reais(total),
    },
    errors: [...new Set(errors)],
  };
}

/** O que se sabe antes de a conta chegar: a regra atual e o preço e o rateio do último fechamento. */
export interface EstimateBase {
  cfg: CalcConfig;
  tariff: TariffDefinition | null;
  last: { averagePrice: number | null; differenceShared: number; unitsVolume: number; units: number } | null;
}

/**
 * Valor aproximado de uma unidade para um consumo ainda não fechado. `consumption` é só o consumo;
 * `total` soma a taxa e, quando dá para prever, a parte da unidade na diferença da conta.
 */
export function estimateCharge(volume: number, { cfg, tariff, last }: EstimateBase): { consumption: number; total: number } | null {
  const v = roundVolume(volume * (cfg.conversionFactor > 0 ? cfg.conversionFactor : 1), cfg.rounding);
  const base = cfg.modality === 'm3_medio' ? (last?.averagePrice != null ? reais(cents(v * last.averagePrice)) : null) : tariff ? tariffCharge(v, tariff).amount : null;
  if (base === null) return null;
  let share = 0;
  if (last && cfg.differenceMode === 'igual' && last.units) share = last.differenceShared / last.units;
  if (last && cfg.differenceMode === 'consumo' && last.unitsVolume > 0) share = (last.differenceShared * v) / last.unitsVolume;
  return { consumption: base, total: reais(cents(base + (cfg.serviceFee || 0) + share)) };
}

// ------------------------------------------------------------ consumo do medidor no ciclo
export type MeterSituation = 'ok' | 'parcial' | 'sem_leituras' | 'virada' | 'desatualizada' | 'compensando';
/** Situações que travam o fechamento até alguém decidir o consumo. */
export const PENDING_SITUATIONS: MeterSituation[] = ['sem_leituras', 'virada', 'desatualizada'];

export interface Point {
  value: number;
  time: Date;
}
export interface MeterOverride {
  mode: 'media' | 'manual';
  /** Consumo do ciclo autorizado, na unidade do medidor. */
  value: number;
  reason: string;
  by: string | null;
  at: string;
}
export interface MeterCycle {
  initial: Point | null;
  final: Point | null;
  /** Consumo medido (sem o ajuste autorizado). */
  measured: number | null;
  consumption: number | null;
  situation: MeterSituation;
  source: 'leitura' | 'media' | 'manual';
  /** Consumo sugerido pela média (soma o que já foi medido ao que falta). */
  suggested: number | null;
  /** Leitura em que o ciclo termina para efeito de cobrança: é dela que o próximo parte. */
  closing: { value: number; estimated: boolean } | null;
  /** A leitura inicial veio do fechamento anterior e é diferente da leitura de hoje. */
  carried: boolean;
}

const DAY = 86_400_000;

export function meterCycle(input: {
  period: {
    initial: Point | null;
    final: Point | null;
    consumption: number | null;
    status: string;
    /** Trocas de medidor no ciclo: a leitura inicial é do visor antigo e a final, do novo. */
    replacements?: { leitura_retirada: number | null }[];
  } | null;
  from: Date;
  to: Date;
  /** Leitura final do fechamento anterior: evita cobrar duas vezes, ou deixar de cobrar, um trecho. */
  previous: { value: number; estimated: boolean } | null;
  dailyAverage: number | null;
  override: MeterOverride | null;
  toleranceDays: number;
}): MeterCycle {
  const { from, to, previous, dailyAverage, override } = input;
  const p = input.period;
  const real = p?.final && p.final.time > from ? p.final : null;
  let initial = p?.initial ?? null;
  let measured = real ? (p?.consumption ?? null) : null;
  let situation: MeterSituation = !real || !p?.initial ? 'sem_leituras' : p.status === 'virada' || measured === null ? 'virada' : p.status === 'parcial' ? 'parcial' : 'ok';
  let carried = false;
  const swap = p?.replacements?.[0];

  if (previous) {
    if (measured !== null && p?.initial) {
      let delta = p.initial.value - previous.value;
      // Média cobrada antes de uma troca: só compensa até onde o medidor retirado mediu, porque o
      // que ele deixou de registrar por defeito não aparece no novo.
      if (swap && previous.estimated) delta = Math.max(delta, -Math.max(0, (swap.leitura_retirada ?? p.initial.value) - p.initial.value));
      carried = Math.abs(delta) > 0.0005;
      measured = r3(measured + delta);
      if (situation === 'parcial') situation = 'ok';
      if (measured < 0) {
        situation = previous.estimated ? 'compensando' : 'virada';
        measured = previous.estimated ? 0 : null;
      }
    }
    initial = { value: previous.value, time: from };
  }
  const missingDays = real ? (to.getTime() - real.time.getTime()) / DAY : (to.getTime() - from.getTime()) / DAY;
  if (measured !== null && (situation === 'ok' || situation === 'parcial') && missingDays > input.toleranceDays) situation = 'desatualizada';

  const full = (to.getTime() - from.getTime()) / DAY;
  const suggested = dailyAverage === null || !PENDING_SITUATIONS.includes(situation) ? null : r3(situation === 'desatualizada' ? measured! + dailyAverage * missingDays : dailyAverage * full);

  const consumption = override ? r3(override.value) : PENDING_SITUATIONS.includes(situation) ? null : measured;
  let closing: MeterCycle['closing'] = null;
  if (situation === 'compensando') closing = { value: previous!.value + (override ? override.value : 0), estimated: true };
  else if (situation === 'virada') closing = real ? { value: real.value, estimated: false } : null;
  else if (override && swap && real) closing = situation === 'desatualizada' ? { value: r3(real.value + Math.max(0, override.value - (measured ?? 0))), estimated: true } : { value: real.value, estimated: false };
  else if (override) closing = initial ? { value: r3(initial.value + override.value), estimated: true } : real ? { value: real.value, estimated: false } : null;
  else if (measured !== null && real) closing = { value: real.value, estimated: false };
  return { initial, final: real, measured, consumption, situation, source: override ? override.mode : 'leitura', suggested, closing, carried };
}
