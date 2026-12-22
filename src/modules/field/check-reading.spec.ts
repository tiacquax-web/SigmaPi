import { readFileSync } from 'fs';
import { describe, expect, it } from 'vitest';
import { checkReading } from './check-reading.js';

const now = new Date('2026-12-22T12:00:00Z');
const prev = { value: 100, time: '2026-11-22T12:00:00Z' };
const base = { readAt: now, previous: prev, utility: 'water', now };
const codes = (r: ReturnType<typeof checkReading>) => r.issues.map((i) => i.code);

describe('trava de leitura impossível', () => {
  it('aceita consumo normal', () => {
    expect(checkReading({ ...base, value: 112.5 })).toEqual({ issues: [], consumption: 12.5, level: 'ok' });
  });
  it('leitura menor que a anterior vai para conferência', () => {
    const r = checkReading({ ...base, value: 99.9 });
    expect(codes(r)).toEqual(['lower']);
    expect(r.level).toBe('review');
  });
  it('dígito a mais é pego pela média do medidor e pelo teto sem histórico', () => {
    expect(codes(checkReading({ ...base, value: 1125, dailyAverage: 0.4 }))).toEqual(['too_high']);
    expect(codes(checkReading({ ...base, value: 1125 }))).toEqual(['too_high']);
  });
  it('medidor geral sem histórico não tem teto', () => {
    expect(checkReading({ ...base, value: 1125, mainMeter: true }).level).toBe('ok');
  });
  it('média quase zero não acusa consumo pequeno', () => {
    expect(checkReading({ ...base, value: 110, dailyAverage: 0.001 }).level).toBe('ok');
  });
  it('avisa quando não houve consumo', () => {
    expect(checkReading({ ...base, value: 100 }).level).toBe('info');
  });
  it('leitura atrasada não pode passar da seguinte', () => {
    expect(codes(checkReading({ ...base, value: 112, next: { value: 110, time: now } }))).toEqual(['above_next']);
  });
  it('recusa valor inválido e data no futuro', () => {
    expect(checkReading({ ...base, value: NaN }).level).toBe('block');
    expect(checkReading({ ...base, value: -1 }).level).toBe('block');
    expect(checkReading({ ...base, value: 101, readAt: new Date(now.getTime() + 3_600_000) }).level).toBe('block');
  });
  it('a cópia usada no celular é idêntica', () => {
    expect(readFileSync('web/src/lib/checkReading.ts', 'utf8')).toBe(readFileSync('src/modules/field/check-reading.ts', 'utf8'));
  });
});
