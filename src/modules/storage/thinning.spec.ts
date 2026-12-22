import { describe, expect, it } from 'vitest';
import { daysToClean } from './thinning.js';

const now = new Date('2026-12-22T07:30:00Z');
const d = (s: string) => new Date(`${s}T00:00:00Z`);
const base = { oldest: d('2026-09-01'), cleanedUntil: null, rawDays: 90, now, max: 400 };
const iso = (l: Date[]) => l.map((x) => x.toISOString().slice(0, 10));

describe('daysToClean', () => {
  it('vai do dia mais antigo até o prazo, sem tocar no dia do limite', () => {
    const r = iso(daysToClean(base));
    expect(r[0]).toBe('2026-09-01');
    expect(r.at(-1)).toBe('2026-09-22'); // 22/12 - 90 dias = 23/09
  });

  it('nada a fazer quando tudo é mais novo que o prazo ou não há leituras', () => {
    expect(daysToClean({ ...base, oldest: d('2026-12-09') })).toEqual([]);
    expect(daysToClean({ ...base, oldest: null })).toEqual([]);
  });

  it('nunca limpa o que o padrão de consumo usa, mesmo com prazo inválido', () => {
    expect(iso(daysToClean({ ...base, rawDays: 1 })).at(-1)).toBe('2026-10-22');
  });

  it('continua de onde parou, voltando 3 dias, e respeita o máximo por rodada', () => {
    expect(iso(daysToClean({ ...base, cleanedUntil: d('2026-09-20') }))[0]).toBe('2026-09-17');
    expect(daysToClean({ ...base, max: 5 })).toHaveLength(5);
  });
});
