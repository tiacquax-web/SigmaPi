import { describe, expect, it } from 'vitest';
import { cycleStartOf, resolvePeriod } from './PeriodPicker';

describe('período de consumo', () => {
  const now = new Date(2026, 11, 9, 15, 0);
  it('ciclo atual começa no dia de corte', () => {
    expect(cycleStartOf(now, 1)).toEqual(new Date(2026, 11, 1));
    expect(cycleStartOf(now, 10)).toEqual(new Date(2026, 10, 10));
  });
  it('ciclo anterior termina onde o atual começa', () => {
    const r = resolvePeriod({ preset: 'last', from: '', to: '' }, 10, now);
    expect(r.from).toEqual(new Date(2026, 9, 10));
    expect(r.to).toEqual(new Date(2026, 10, 10));
  });
  it('datas escolhidas: o dia final é inclusivo', () => {
    const r = resolvePeriod({ preset: 'custom', from: '2026-11-01', to: '2026-11-30' }, 1, now);
    expect(r.from).toEqual(new Date(2026, 10, 1));
    expect(r.to).toEqual(new Date(2026, 11, 1));
  });
});
