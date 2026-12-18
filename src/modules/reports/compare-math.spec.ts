import { describe, expect, it } from 'vitest';
import { chooseBucket, compareSummary, parsePeriod, resolvePeriod, slotKey } from './compare-math.js';

const TZ = 'America/Sao_Paulo';

describe('compare-math', () => {
  it('lê dia único e intervalo, e recusa datas inválidas', () => {
    expect(parsePeriod('2026-12-18')).toEqual({ from: '2026-12-18', to: '2026-12-18' });
    expect(parsePeriod('2026-12-31..2026-12-01')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(parsePeriod('2026-02-30')).toBeNull();
    expect(parsePeriod('ontem')).toBeNull();
  });

  it('dias únicos são comparados hora a hora; meses, dia a dia', () => {
    expect(chooseBucket([{ from: '2026-12-18', to: '2026-12-18' }, { from: '2026-12-17', to: '2026-12-17' }])).toBe('hour');
    expect(chooseBucket([{ from: '2026-12-01', to: '2026-12-31' }])).toBe('day');
    expect(chooseBucket([{ from: '2026-12-01', to: '2026-12-31' }], 'hour')).toBe('day');
  });

  it('monta os intervalos no fuso local', () => {
    const p = resolvePeriod({ from: '2026-12-18', to: '2026-12-18' }, 'hour', TZ);
    expect(p.slots).toHaveLength(24);
    expect(p.start.toISOString()).toBe('2026-12-18T03:00:00.000Z');
    expect(p.end.toISOString()).toBe('2026-12-19T03:00:00.000Z');
    expect(slotKey(new Date('2026-12-18T03:30:00Z'), 'hour', TZ)).toBe('2026-12-18T00');
    expect(slotKey(new Date('2026-12-19T02:59:00Z'), 'day', TZ)).toBe('2026-12-18');
    const m = resolvePeriod({ from: '2026-11-01', to: '2026-11-30' }, 'day', TZ);
    expect(m.slots).toHaveLength(30);
    expect(m.slots[29]).toBe('2026-11-30');
  });

  it('com o 1º período em andamento, compara só até o mesmo horário', () => {
    const today = resolvePeriod({ from: '2026-12-18', to: '2026-12-18' }, 'hour', TZ);
    const yesterday = resolvePeriod({ from: '2026-12-17', to: '2026-12-17' }, 'hour', TZ);
    const now = new Date('2026-12-18T05:30:00Z'); // 02:30 local: horas 00 e 01 fechadas
    const fill = (n: number, v: number) => Array.from({ length: 24 }, (_, i) => (i < n ? v : null));
    const items = [
      { id: 'a', values: [fill(3, 2), fill(24, 1)] },
      { id: 'b', values: [fill(3, 1), fill(24, 1)] },
    ];
    const s = compareSummary([today, yesterday], items, 'hour', now, TZ);
    expect(s.firstComplete).toBe(false);
    expect(s.completedSlots).toBe(2);
    expect(s.periods[0].total).toBe(9);
    expect(s.periods[0].sameTime).toBe(6); // 2 horas x (2 + 1)
    expect(s.periods[1].sameTime).toBe(4); // 2 horas x (1 + 1)
    expect(s.periods[1].total).toBe(48);
    expect(s.periods[1].variationPercent).toBe(50);
    expect(s.items[0].variationPercent).toBe(100);
    expect(s.periods[1].peak).toEqual({ key: '2026-12-17T00', value: 2 });
  });

  it('períodos completos usam o total e a média por dia', () => {
    const a = resolvePeriod({ from: '2026-12-01', to: '2026-12-07' }, 'day', TZ);
    const b = resolvePeriod({ from: '2026-11-24', to: '2026-11-30' }, 'day', TZ);
    const s = compareSummary([a, b], [{ id: 'x', values: [Array(7).fill(10), [...Array(6).fill(10), null]] }], 'day', new Date('2026-12-18T12:00:00Z'), TZ);
    expect(s.periods[0].total).toBe(70);
    expect(s.periods[0].dailyAverage).toBe(10);
    expect(s.periods[1].total).toBe(60);
    expect(s.periods[1].variationPercent).toBe(16.7);
    expect(s.periods[1].itemsWithData).toBe(1);
  });
});
