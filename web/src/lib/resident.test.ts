import { describe, expect, it } from 'vitest';
import { goalView, rangeText, suggestedGoal } from './resident';

const at = (y: number, m: number, d: number) => new Date(y, m - 1, d).toISOString();

describe('área do morador', () => {
  it('mostra o último dia do ciclo, não a meia-noite seguinte', () => {
    expect(rangeText({ from: at(2026, 11, 10), to: at(2026, 12, 10) })).toBe('10/11/2026 a 09/12/2026');
  });

  it('explica a situação da meta', () => {
    const base = { unit: 'm3', forecast: { volume: 12, basis: 'ritmo' as const } };
    expect(goalView({ ...base, consumption: 4, goal: { value: 10, status: 'forecast' } })).toEqual({ used: 40, expected: 100, status: 'forecast', text: 'No ritmo atual, vai passar da meta' });
    expect(goalView({ ...base, consumption: 11.5, goal: { value: 10, status: 'over' } })).toMatchObject({ used: 100, text: 'Você passou da meta em 1,5 m³' });
    expect(goalView({ ...base, consumption: 4, goal: { value: 15, status: 'ok' } })!.text).toBe('Faltam 11 m³ para chegar à meta');
    expect(goalView({ ...base, consumption: 4, goal: null })).toBeNull();
  });

  it('sugere meta 10% abaixo do costume', () => {
    const cycle = { from: at(2026, 6, 1), to: at(2026, 7, 1) };
    expect(suggestedGoal({ cycle, dailyAverage: 0.5 })).toBe(14);
    expect(suggestedGoal({ cycle, dailyAverage: 0.1 })).toBe(2.7);
    expect(suggestedGoal({ cycle, dailyAverage: null })).toBeNull();
  });
});
