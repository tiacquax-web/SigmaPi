import { describe, expect, it } from 'vitest';
import { consumptionTotals, periodConsumption, shares } from './period-consumption.js';

const from = new Date('2026-11-01T03:00:00Z');
const p = (iso: string, value: number) => ({ time: new Date(iso), value });

describe('consumo do período', () => {
  it('diferença das leituras com multiplicador', () => {
    const r = periodConsumption(p('2026-10-31T23:00:00Z', 100), p('2026-11-30T23:00:00Z', 112.5), from, 1);
    expect(r).toMatchObject({ consumption: 12.5, status: 'ok' });
  });
  it('parcial quando a primeira leitura é depois do início', () => {
    expect(periodConsumption(p('2026-11-10T00:00:00Z', 5), p('2026-11-30T00:00:00Z', 9), from).status).toBe('parcial');
  });
  it('virada do medidor e falta de leituras', () => {
    expect(periodConsumption(p('2026-10-31T00:00:00Z', 9999), p('2026-11-30T00:00:00Z', 3), from)).toMatchObject({ consumption: null, status: 'virada' });
    expect(periodConsumption(null, null, from).status).toBe('sem_leituras');
  });
  it('medidor geral fica fora da soma das unidades', () => {
    const l = (consumo: number | null, medidor_geral = false, tipo = 'water') => ({ tipo, unidade_medida: 'm3', consumo, medidor_geral });
    expect(consumptionTotals([l(10.5), l(4.5), l(null), l(20, true), l(3, false, 'gas')])).toEqual({
      totals: [{ tipo: 'water', unidade: 'm3', total: 15 }, { tipo: 'gas', unidade: 'm3', total: 3 }],
      mainTotals: [{ tipo: 'water', unidade: 'm3', total: 20 }],
    });
    expect(consumptionTotals([l(20, true)])).toEqual({ totals: [], mainTotals: [{ tipo: 'water', unidade: 'm3', total: 20 }] });
  });
  it('participação no total', () => {
    expect(shares([30, 10, null])).toEqual([75, 25, null]);
    expect(shares([0, 0])).toEqual([null, null]);
  });
});

import { splitUnit } from './condominiums.service.js';
describe('separar bloco e unidade', () => {
  it('reconhece formatos comuns', () => {
    expect(splitUnit('Torre A - 101')).toEqual({ block: 'Torre A', number: '101' });
    expect(splitUnit('Bloco 2 Apto 34')).toEqual({ block: 'Bloco 2', number: '34' });
    expect(splitUnit('Apto 101')).toEqual({ block: '', number: '101' });
    expect(splitUnit('Loja 03')).toEqual({ block: '', number: 'Loja 03' });
  });
});
