import { describe, expect, it } from 'vitest';
import { dayPreset, periodLabel, periodPreset, rangeParam, slotAxisLabel, slotKeyLabel, variationText } from './compare';

const now = new Date(2026, 11, 18, 14, 30); // sex, 18/12/2026 14:30 local

describe('comparação de consumo', () => {
  it('atalhos de dias', () => {
    expect(dayPreset('today-yesterday', now)).toEqual(['2026-12-18', '2026-12-17']);
    expect(dayPreset('today-lastweek', now)).toEqual(['2026-12-18', '2026-12-11']);
    expect(dayPreset('yesterday-before', now)).toEqual(['2026-12-17', '2026-12-16']);
  });
  it('atalhos de períodos', () => {
    expect(periodPreset('week', now)).toEqual([
      { from: '2026-12-12', to: '2026-12-18' },
      { from: '2026-12-05', to: '2026-12-11' },
    ]);
    expect(periodPreset('month', now)).toEqual([
      { from: '2026-12-01', to: '2026-12-18' },
      { from: '2026-11-01', to: '2026-11-30' },
    ]);
    expect(periodPreset('year', now)[1]).toEqual({ from: '2025-12-01', to: '2025-12-31' });
    expect(rangeParam({ from: '2026-12-01', to: '2026-12-31' })).toBe('2026-12-01..2026-12-31');
    expect(rangeParam({ from: '2026-12-18', to: '2026-12-18' })).toBe('2026-12-18');
  });
  it('rótulos', () => {
    expect(periodLabel({ from: '2026-12-18', to: '2026-12-18' }, now)).toBe('Hoje');
    expect(periodLabel({ from: '2026-12-17', to: '2026-12-17' }, now)).toBe('Ontem');
    expect(periodLabel({ from: '2026-12-11', to: '2026-12-11' }, now)).toBe('sex, 11/12');
    expect(periodLabel({ from: '2026-11-01', to: '2026-11-30' }, now)).toBe('nov/2026');
    expect(periodLabel({ from: '2026-12-01', to: '2026-12-18' }, now)).toBe('dez/2026 (até hoje)');
    expect(periodLabel({ from: '2026-12-05', to: '2026-12-11' }, now)).toBe('05/12 a 11/12');
    expect(slotAxisLabel('hour', 14)).toBe('14h');
    expect(slotAxisLabel('day', 0)).toBe('Dia 1');
    expect(slotKeyLabel('2026-12-17T09')).toBe('qui 17/12, 09h');
    expect(variationText(12.5)).toBe('+12,5%');
    expect(variationText(-3)).toBe('-3%');
  });
});
