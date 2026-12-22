import { describe, expect, it } from 'vitest';
import { clip, cycleAt, forecast, goalStatus, ownsCycle } from './resident-math.js';

const TZ = 'America/Sao_Paulo';
const d = (s: string) => new Date(`${s}T00:00:00-03:00`);

describe('período do morador', () => {
  it('ciclos de leitura para trás, atravessando o ano', () => {
    const now = new Date('2026-01-10T15:00:00Z');
    expect(cycleAt(now, TZ, 5)).toEqual({ from: d('2026-01-05'), to: d('2026-02-05') });
    expect(cycleAt(now, TZ, 20)).toEqual({ from: d('2025-12-20'), to: d('2026-01-20') });
    expect(cycleAt(now, TZ, 5, 2)).toEqual({ from: d('2025-11-05'), to: d('2025-12-05') });
  });
  it('quem saiu não vê o que veio depois; quem entrou não vê o de antes', () => {
    const cycle = { from: d('2026-03-01'), to: d('2026-04-01') };
    const now = d('2026-05-01');
    const left = { startsAt: d('2025-01-01'), endsAt: d('2026-03-11') };
    const arrived = { startsAt: d('2026-03-11'), endsAt: null };
    expect(clip(cycle, left, now)).toEqual({ from: d('2026-03-01'), to: d('2026-03-11') });
    expect(clip(cycle, arrived, now)).toEqual({ from: d('2026-03-11'), to: d('2026-04-01') });
    expect(clip({ from: d('2026-04-01'), to: d('2026-05-01') }, left, now)).toBeNull();
    expect(clip({ from: d('2026-02-01'), to: d('2026-03-01') }, arrived, now)).toBeNull();
  });
  it('a conta é de quem morava no fim do ciclo', () => {
    const cycle = { to: d('2026-04-01') };
    expect(ownsCycle(cycle, { startsAt: d('2025-01-01'), endsAt: d('2026-03-11') })).toBe(false);
    expect(ownsCycle(cycle, { startsAt: d('2025-01-01'), endsAt: d('2026-04-01') })).toBe(true);
    expect(ownsCycle(cycle, { startsAt: d('2026-03-11'), endsAt: null })).toBe(true);
    expect(ownsCycle(cycle, { startsAt: d('2026-04-01'), endsAt: null })).toBe(false);
  });
});

describe('previsão', () => {
  const cycle = { from: d('2026-04-01'), to: d('2026-05-01') };
  const at = (day: string, consumption: number | null, dailyAverage: number | null, lastReading: Date | null = d(day)) =>
    forecast({ cycle, from: cycle.from, lastReading, consumption, dailyAverage, now: d(day) });
  it('segue o ritmo do ciclo', () => {
    expect(at('2026-04-11', 5, null)).toEqual({ volume: 15, basis: 'ritmo' });
    expect(at('2026-04-11', 5, 0.1)).toEqual({ volume: 15, basis: 'ritmo' });
  });
  it('no começo do ciclo usa mais a média anterior', () => {
    const f = at('2026-04-02', 2, 0.4)!;
    expect(f.basis).toBe('media');
    expect(f.volume).toBeLessThan(25);
    expect(at('2026-04-02', 2, null)).toBeNull();
  });
  it('medidor lido uma vez por mês usa só a média', () => {
    expect(at('2026-04-20', 0, 0.4, d('2026-04-01'))).toEqual({ volume: 12, basis: 'media' });
    expect(at('2026-04-20', null, null, null)).toBeNull();
  });
  it('situação da meta', () => {
    expect(goalStatus(10, 11, null)).toBe('over');
    expect(goalStatus(10, 5, { volume: 12, basis: 'ritmo' })).toBe('forecast');
    expect(goalStatus(10, 5, { volume: 10, basis: 'ritmo' })).toBe('ok');
  });
});
