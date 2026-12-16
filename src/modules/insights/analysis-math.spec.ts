import { describe, expect, it } from 'vitest';
import { daysBetween, dayKey, median, movingAverage, pctChange, projectCycle, rankFlags } from './analysis-math.js';

const TZ = 'America/Sao_Paulo';

describe('análises: cálculos', () => {
  it('mediana e variação', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    expect(median([])).toBeNull();
    expect(pctChange(15, 10)).toBe(50);
    expect(pctChange(5, 0)).toBeNull();
  });

  it('média móvel ignora dias sem dado', () => {
    expect(movingAverage([2, 4, null, 6], 3)).toEqual([2, 3, 3, 5]);
  });

  it('dias locais do período', () => {
    // 00:00 de 01/12 em São Paulo = 03:00 UTC
    const from = new Date('2026-12-01T03:00:00Z');
    const to = new Date('2026-12-04T03:00:00Z');
    expect(daysBetween(from, to, TZ)).toEqual(['2026-12-01', '2026-12-02', '2026-12-03']);
    expect(dayKey(new Date('2026-12-01T02:30:00Z'), TZ)).toBe('2026-11-30');
  });

  it('previsão do ciclo', () => {
    expect(projectCycle(100, 10, 10, 30)).toBe(300);
    expect(projectCycle(100, null, 10, 30)).toBeNull();
  });

  it('sinais do ranking', () => {
    expect(rankFlags({ total: null, previous: 1, nightBase: null }, { median: 1, leakMin: 0.001 })).toEqual(['sem_leitura']);
    expect(rankFlags({ total: 5, previous: 2, nightBase: 0.01 }, { median: 2, leakMin: 0.001 })).toEqual(['vazamento', 'alto', 'subiu']);
    expect(rankFlags({ total: 2, previous: 2, nightBase: 0 }, { median: 2, leakMin: 0.001 })).toEqual([]);
  });
});
