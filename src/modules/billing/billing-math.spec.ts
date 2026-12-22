import { describe, expect, it } from 'vitest';
import { CalcConfig, CalcUnit, calculate, estimateCharge, meterCycle, splitCents, tariffCharge, TariffDefinition, validateTariff } from './billing-math.js';

const cfg: CalcConfig = { modality: 'm3_medio', averageBase: 'conta', differenceMode: 'condominio', excessFrom: 10, shareCredit: false, rounding: 'exato', conversionFactor: 1, serviceFee: 0, serviceFeeLabel: '' };
const u = (id: string, volume: number | null, extra: Partial<CalcUnit> = {}): CalcUnit => ({ id, volume, common: false, idealFraction: null, adjustment: 0, ...extra });
const sabesp: TariffDefinition = {
  mode: 'progressiva',
  tiers: [
    { upTo: 10, price: 38.34, sewagePrice: 38.34, fixed: true },
    { upTo: 20, price: 6.01, sewagePrice: 6.01 },
    { upTo: 50, price: 14.98, sewagePrice: 14.98 },
    { upTo: null, price: 16.5, sewagePrice: 16.5 },
  ],
};
const sum = (r: ReturnType<typeof calculate>) => Math.round(r.units.reduce((n, x) => n + x.total, 0) * 100) / 100;

describe('estimativa antes do fechamento', () => {
  const last = { averagePrice: 10, differenceShared: 100, unitsVolume: 50, units: 4 };
  it('usa o preço e o rateio do último fechamento, mais a taxa', () => {
    expect(estimateCharge(5, { cfg: { ...cfg, serviceFee: 2 }, tariff: null, last })).toEqual({ consumption: 50, total: 52 });
    expect(estimateCharge(5, { cfg: { ...cfg, differenceMode: 'igual' }, tariff: null, last })!.total).toBe(75);
    expect(estimateCharge(5, { cfg: { ...cfg, differenceMode: 'consumo' }, tariff: null, last })!.total).toBe(60);
  });
  it('com tabela de tarifas não depende de fechamento anterior', () => {
    expect(estimateCharge(12, { cfg: { ...cfg, modality: 'concessionaria' }, tariff: sabesp, last: null })!.total).toBe(100.72);
  });
  it('sem preço conhecido não inventa valor', () => {
    expect(estimateCharge(5, { cfg, tariff: null, last: null })).toBeNull();
  });
});

describe('diferença pelo excedente', () => {
  const minimum: TariffDefinition = { mode: 'progressiva', tiers: [{ upTo: 10, price: 80, fixed: true }, { upTo: null, price: 0 }] };
  const c = { ...cfg, modality: 'concessionaria' as const, differenceMode: 'excedente' as const };
  it('todas pagam o mínimo e o resto da conta é dividido por quem passou dele', () => {
    const r = calculate([u('a', 8), u('b', 14), u('c', 16)], c, { total: 340, volume: 40 }, minimum);
    expect(r.errors).toEqual([]);
    expect(r.units.map((x) => x.total)).toEqual([80, 120, 140]);
    expect(r.units[1].breakdown[1]).toEqual({ label: 'Excedente de 10 m³', quantity: 4, unitPrice: 10, amount: 40 });
  });
  it('sem ninguém acima do mínimo, pede outra regra', () => {
    expect(calculate([u('a', 8)], c, { total: 340, volume: 40 }, minimum).errors[0]).toMatch(/Nenhuma unidade passou de 10/);
  });
});

describe('tarifa', () => {
  it('progressiva: 28 m³ com mínimo de 10 m³ (exemplo do manual da CAS)', () => {
    // 76,68 + 10 × 12,02 + 8 × 29,96
    expect(tariffCharge(28, sabesp).amount).toBe(436.56);
    expect(tariffCharge(0, sabesp).amount).toBe(76.68);
    expect(tariffCharge(10, sabesp).amount).toBe(76.68);
    expect(tariffCharge(10.5, sabesp).amount).toBe(82.7); // 38,34 + 3,01 (água) + 41,345 (esgoto)
  });
  it('faixa única, esgoto em percentual e tarifa básica', () => {
    const d: TariffDefinition = { mode: 'unica', sewagePercent: 80, fixedFee: 5, tiers: [{ upTo: 10, price: 2 }, { upTo: null, price: 3 }] };
    expect(tariffCharge(20, d).amount).toBe(5 + 60 + 48);
    expect(tariffCharge(10, d).amount).toBe(5 + 20 + 16);
  });
  it('valida as faixas', () => {
    expect(validateTariff(sabesp)).toEqual([]);
    expect(validateTariff({ mode: 'progressiva', tiers: [{ upTo: 10, price: 1 }] })).toHaveLength(1);
    expect(validateTariff({ mode: 'progressiva', tiers: [{ upTo: 10, price: 1 }, { upTo: 5, price: 1 }, { upTo: null, price: 1 }] })).toHaveLength(1);
  });
});

describe('modalidades', () => {
  it('m³ médio pelo volume da conta: R$ 10.400 / 1.950 m³ × 28 m³ = R$ 149,33', () => {
    const r = calculate([u('a', 28)], cfg, { total: 10400, volume: 1950 }, null);
    expect(r.units[0].total).toBe(149.33);
    expect(r.totals.difference).toBe(10250.67);
    expect(r.totals.differenceKept).toBe(10250.67);
  });
  it('m³ médio pela soma das unidades: distribui a conta inteira, centavo por centavo', () => {
    const r = calculate([u('a', 1), u('b', 1), u('c', 1)], { ...cfg, averageBase: 'unidades' }, { total: 100, volume: null }, null);
    expect(r.units.map((x) => x.total)).toEqual([33.34, 33.33, 33.33]);
    expect(r.totals.difference).toBe(0);
  });
  it('concessionária e própria usam a tabela; sem tabela, avisa', () => {
    expect(calculate([u('a', 28)], { ...cfg, modality: 'concessionaria' }, { total: null, volume: null }, sabesp).units[0].total).toBe(436.56);
    expect(calculate([u('a', 28)], { ...cfg, modality: 'propria' }, { total: null, volume: null }, { mode: 'progressiva', tiers: [{ upTo: null, price: 9.9 }] }).units[0].total).toBe(277.2);
    expect(calculate([u('a', 28)], { ...cfg, modality: 'propria' }, { total: null, volume: null }, null).errors).toHaveLength(1);
  });
  it('sem o valor ou o volume da conta não calcula o m³ médio', () => {
    expect(calculate([u('a', 1)], cfg, { total: null, volume: 10 }, null).errors).toHaveLength(1);
    expect(calculate([u('a', 1)], cfg, { total: 10, volume: null }, null).errors).toHaveLength(1);
  });
  it('conversão de gás (m³ para kg) e arredondamento de volume', () => {
    const own: TariffDefinition = { mode: 'progressiva', tiers: [{ upTo: null, price: 10 }] };
    expect(calculate([u('a', 2)], { ...cfg, modality: 'propria', conversionFactor: 2.3 }, { total: null, volume: null }, own).units[0].total).toBe(46);
    expect(calculate([u('a', 2.9)], { ...cfg, modality: 'propria', rounding: 'truncado' }, { total: null, volume: null }, own).units[0].total).toBe(20);
  });
});

describe('diferença da conta', () => {
  const units = [u('a', 10, { idealFraction: 1 }), u('b', 30, { idealFraction: 3 }), u('comum', 5, { common: true })];
  const bill = { total: 1000, volume: 100 };
  it.each([
    ['igual', [400, 600]],
    ['consumo', [250, 750]],
    ['fracao', [250, 750]],
  ] as const)('%s: as unidades somam a conta inteira', (differenceMode, expected) => {
    const r = calculate(units, { ...cfg, differenceMode }, bill, null);
    expect(r.units.map((x) => x.total)).toEqual([...expected, 0]);
    expect(sum(r)).toBe(1000);
    expect(r.totals.volumeDifference).toBe(55);
  });
  it('taxa e ajuste entram por fora da conta; área comum não paga', () => {
    const r = calculate([u('a', 10, { adjustment: -5 }), u('comum', 5, { common: true })], { ...cfg, serviceFee: 3.5 }, bill, null);
    expect(r.units.map((x) => x.total)).toEqual([98.5, 0]);
    expect(r.units[0].breakdown.reduce((n, b) => n + b.amount, 0)).toBeCloseTo(98.5);
  });
  it('unidades somando mais que a conta: só devolve se o condomínio escolher', () => {
    const c = { ...cfg, modality: 'concessionaria' as const, differenceMode: 'igual' as const };
    expect(sum(calculate([u('a', 28), u('b', 28)], c, { total: 800, volume: 56 }, sabesp))).toBe(873.12);
    expect(sum(calculate([u('a', 28), u('b', 28)], { ...c, shareCredit: true }, { total: 800, volume: 56 }, sabesp))).toBe(800);
  });
  it('fração ideal incompleta é erro', () => {
    expect(calculate([u('a', 1)], { ...cfg, differenceMode: 'fracao' }, bill, null).errors[0]).toMatch(/fração ideal/);
  });
  it('splitCents distribui sobras e aceita valores negativos', () => {
    expect(splitCents(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(splitCents(-100, [1, 0, 2])).toEqual([-33, 0, -67]);
  });
});

describe('consumo do medidor no ciclo', () => {
  const from = new Date('2026-11-01T03:00:00Z');
  const to = new Date('2026-12-01T03:00:00Z');
  const pt = (value: number, d: string) => ({ value, time: new Date(d) });
  const base = { from, to, previous: null, dailyAverage: 0.5, override: null, toleranceDays: 3 };
  const good = { initial: pt(100, '2026-11-01T02:00:00Z'), final: pt(112, '2026-12-01T02:00:00Z'), consumption: 12, status: 'ok' };

  it('leitura normal', () => {
    expect(meterCycle({ ...base, period: good })).toMatchObject({ consumption: 12, situation: 'ok', closing: { value: 112, estimated: false }, suggested: null });
  });
  it('sem leitura no ciclo: consumo zero não é aceito, fica pendente e sugere a média', () => {
    const stale = { ...good, final: pt(100, '2026-10-20T00:00:00Z'), consumption: 0 };
    expect(meterCycle({ ...base, period: stale })).toMatchObject({ consumption: null, situation: 'sem_leituras', suggested: 15 });
  });
  it('parou de comunicar no meio: soma o medido com a média dos dias que faltam', () => {
    const half = { ...good, final: pt(106, '2026-11-21T03:00:00Z'), consumption: 6 };
    expect(meterCycle({ ...base, period: half })).toMatchObject({ consumption: null, situation: 'desatualizada', suggested: 11 });
  });
  it('média autorizada é descontada no ciclo seguinte (não cobra duas vezes)', () => {
    const ov = { mode: 'media' as const, value: 15, reason: 'sem sinal', by: 'x', at: '' };
    const c1 = meterCycle({ ...base, period: { initial: good.initial, final: pt(100, '2026-10-31T00:00:00Z'), consumption: 0, status: 'ok' }, override: ov });
    expect(c1).toMatchObject({ consumption: 15, source: 'media', closing: { value: 115, estimated: true } });
    // No ciclo seguinte a leitura volta em 130: consumo real de 30 em dois ciclos, 15 já cobrados.
    const c2 = meterCycle({ ...base, period: { initial: good.initial, final: pt(130, '2026-12-01T02:00:00Z'), consumption: 30, status: 'ok' }, previous: c1.closing });
    expect(c2).toMatchObject({ consumption: 15, situation: 'ok', carried: true });
    // Se o real ficou abaixo do estimado, não cobra e carrega o crédito.
    const c3 = meterCycle({ ...base, period: { initial: good.initial, final: pt(110, '2026-12-01T02:00:00Z'), consumption: 10, status: 'ok' }, previous: c1.closing });
    expect(c3).toMatchObject({ consumption: 0, situation: 'compensando', closing: { value: 115, estimated: true } });
  });
  it('troca de medidor no ciclo: o próximo parte do visor novo', () => {
    const replacements = [{ leitura_retirada: 104 }];
    const swapped = { initial: good.initial, final: pt(7, '2026-12-01T02:00:00Z'), consumption: 11, status: 'ok', replacements };
    expect(meterCycle({ ...base, period: swapped })).toMatchObject({ consumption: 11, situation: 'ok', closing: { value: 7, estimated: false } });
    // Consumo informado porque o antigo travou: o novo não devolve essa diferença.
    const ov = { mode: 'manual' as const, value: 15, reason: 'travado', by: null, at: '' };
    expect(meterCycle({ ...base, period: swapped, override: ov })).toMatchObject({ consumption: 15, closing: { value: 7, estimated: false } });
    // Média cobrada no ciclo anterior (115) e medidor antigo retirado em 104: compensa só os 4 medidos nele.
    expect(meterCycle({ ...base, period: swapped, previous: { value: 115, estimated: true } })).toMatchObject({ consumption: 7, situation: 'ok' });
  });
  it('virada fica pendente e o próximo ciclo parte da leitura nova', () => {
    const v = { ...good, final: pt(3, '2026-12-01T02:00:00Z'), consumption: null, status: 'virada' };
    expect(meterCycle({ ...base, period: v })).toMatchObject({ consumption: null, situation: 'virada', closing: { value: 3, estimated: false } });
  });
});
